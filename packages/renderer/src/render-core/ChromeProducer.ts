// packages/renderer/src/render-core/ChromeProducer.ts
import type { SnapLine } from '@repo/engine/snapping';
import type { SharedEngineContext } from '../core/EnginePlugin';
import type { FlatChromeState } from './encodeChrome';
import { serializeChrome } from './encodeChrome';
import { buildChromeState, type MarqueeDragWorld } from './ChromeStateBuilder';
import { collectSelectionChrome } from './collectSelectionChrome';
import { collectHoverChrome } from './collectHoverChrome';
import { collectCornerHandlesChrome } from './collectCornerHandlesChrome';
import { collectPathEditChrome } from './collectPathEditChrome';
import { collectPenCreationChrome } from './collectPenCreationChrome';
import {
  collectContainerLabelsChrome,
  createCanvasLabelMeasurer,
} from './collectContainerLabelsChrome';
import type { LabelMeasure } from '../rendering/helpers/containerLabelLayout';
import type { MarqueeState } from '../interactions/gestures/MarqueeInteraction';
import type { PenPreviewState } from '../rendering/PenPreviewRenderer';

/** The marquee getter the `'selection'` plugin (SelectionHandler) exposes. */
interface MarqueeSource {
  readonly marquee: MarqueeState | null;
}

/** The snap-guides getter the `'snap'` plugin (SnapGuideStore / SnapRenderer) exposes. */
interface SnapGuideSource {
  getGuides(): readonly SnapLine[];
}

/** The pen-state getter the `'pen-creation'` plugin (PenCreationHandler) exposes. */
interface PenPreviewSource {
  getPenPreviewState(): PenPreviewState | null;
}

/**
 * Gathers the per-frame chrome from a render-AGNOSTIC engine context and encodes
 * it for the render-core chrome channel (`set_chrome`). This is the production
 * chrome PRODUCER the forked `RenderCoreCanvasEngine` drives each frame — the
 * counterpart to the PixiJS engine's `rendering/` chrome plugins (Selection /
 * Hover / ContainerLabel / CornerRadius / PathEdit renderers), which the fork
 * omits.
 *
 * The CONTEXT-DERIVABLE chrome lives here: selection boxes + size badge, the
 * hover outline, container labels, corner-radius handles, and the path-edit
 * vertex overlay — all pure transforms of `(graph, selection, presence,
 * worldTransformCache, viewport, theme, lodFlags)`.
 *
 * GESTURE-TRANSIENT chrome — the marquee rubber-band, snap guide lines, and the
 * pen creation preview — is ALSO gathered here (9b.13). Under the PixiJS engine
 * the gesture pushed these into a dedicated renderer (`getPlugin('marquee')`, …);
 * the fork has no such renderer, so the producer sources the SAME live gesture
 * state through the backend-neutral plugins it already shares with both engines:
 *   - marquee → the `'selection'` plugin's `marquee` getter (SelectionHandler),
 *   - snap guides → the `'snap'` plugin's `getGuides()` (SnapGuideStore under the
 *     fork; SnapRenderer under PixiJS — both expose the same surface),
 *   - pen creation → the `'pen-creation'` handler's `getPenPreviewState()`, fed
 *     through `collectPenCreationChrome`.
 *
 * Live-measurement chrome (`collectMeasurementChrome` + friends) has no live
 * gesture producer yet (no gesture computes `Measurement[]` today), so it is not
 * gathered here — it lands when a measurement gesture drives it.
 */
export class ChromeProducer {
  private readonly context: SharedEngineContext;
  private readonly measure: (text: string, fontSize: number) => LabelMeasure;

  constructor(context: SharedEngineContext) {
    this.context = context;
    // A canvas-backed measurer when a DOM is available (production); a font-size
    // box otherwise (headless tests) so collision AABBs still have a second axis.
    this.measure =
      createCanvasLabelMeasurer() ??
      ((_text: string, fontSize: number) => ({ width: 0, height: fontSize }));
  }

  /** Build the per-frame `FlatChromeState` from the live context. */
  build(): FlatChromeState {
    const ctx = this.context;
    const { selectedIds, hoveredId, dropTargetFrameId } = ctx.state.getSelection();
    const graph = ctx.state.getGraph();
    const presence = ctx.presence;
    const wtc = ctx.worldTransformCache;
    const viewport = ctx.state.getViewport();
    const { theme, selectionColor, primaryColor } = ctx.state.getTheme();
    const { activeTool } = ctx.state.getActiveTool();
    const editingPathId = ctx.state.getEditingPathId();

    // A live transform gesture hides the corner-radius handles (matches the
    // PixiJS CornerRadiusRenderer gate).
    const local = presence.getLocalPresence();
    const transformActive =
      local !== null && (local.kind === 'resize' || local.kind === 'rotate' || local.kind === 'scale');

    const selection =
      selectedIds.size > 0 || dropTargetFrameId !== null
        ? collectSelectionChrome({
            selectedIds,
            dropTargetFrameId,
            graph,
            presence,
            worldTransformCache: wtc,
          })
        : null;

    const hover = collectHoverChrome({
      hoveredId,
      selectedIds,
      tool: activeTool,
      graph,
      presence,
      worldTransformCache: wtc,
    });

    const cornerHandle = collectCornerHandlesChrome({
      selectedIds,
      transformActive,
      scale: viewport.scale,
      graph,
      presence,
      worldTransformCache: wtc,
    });

    const pathEditVertices = collectPathEditChrome({
      editingPathId,
      graph,
      presence,
      worldTransformCache: wtc,
    });

    // ── Gesture-transient chrome (9b.13) ──────────────────────────────────────
    // Sourced from the shared backend-neutral plugins (see class doc). Each is
    // absent (null / empty) when its gesture isn't in flight.
    const marqueeState = ctx.getPlugin<MarqueeSource>('selection')?.marquee ?? null;
    const marquee: MarqueeDragWorld | null = marqueeState
      ? {
          startX: marqueeState.startX,
          startY: marqueeState.startY,
          currentX: marqueeState.currentX,
          currentY: marqueeState.currentY,
        }
      : null;

    const snapLines = ctx.getPlugin<SnapGuideSource>('snap')?.getGuides() ?? [];

    const penState = ctx.getPlugin<PenPreviewSource>('pen-creation')?.getPenPreviewState() ?? null;
    const penChrome = collectPenCreationChrome({ pen: penState, viewport });

    // Path-edit and pen-creation share the `pathVertices` slot (mutually exclusive
    // — you can't path-edit a committed node while drawing a new one). When a pen
    // gesture is live its vertices win; otherwise the path-edit overlay's.
    const pathVertices = penState ? penChrome.pathVertices : pathEditVertices;

    const containerLabels = collectContainerLabelsChrome({
      graph,
      presence,
      worldTransformCache: wtc,
      viewport,
      selectedIds,
      hoveredId,
      theme,
      selectionColor,
      lodFlags: ctx.lodFlags,
      measure: this.measure,
    });

    return buildChromeState({
      selection,
      hover,
      cornerHandles: cornerHandle ? [cornerHandle] : [],
      pathVertices,
      penGuides: penChrome.penGuides,
      containerLabels,
      marquee,
      snapLines,
      theme,
      selectionColor,
      primaryColor,
    });
  }

  /** Build + encode the per-frame chrome buffer for `core.setChrome(bytes)`. */
  serialize(): Uint8Array {
    return serializeChrome(this.build());
  }
}
