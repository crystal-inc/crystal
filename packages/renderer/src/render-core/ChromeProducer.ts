// packages/renderer/src/render-core/ChromeProducer.ts
import type { SharedEngineContext } from '../core/EnginePlugin';
import type { FlatChromeState } from './encodeChrome';
import { serializeChrome } from './encodeChrome';
import { buildChromeState } from './ChromeStateBuilder';
import { collectSelectionChrome } from './collectSelectionChrome';
import { collectHoverChrome } from './collectHoverChrome';
import { collectCornerHandlesChrome } from './collectCornerHandlesChrome';
import { collectPathEditChrome } from './collectPathEditChrome';
import {
  collectContainerLabelsChrome,
  createCanvasLabelMeasurer,
} from './collectContainerLabelsChrome';
import type { LabelMeasure } from '../rendering/helpers/containerLabelLayout';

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
 * pen/pencil creation preview — is NOT gathered here: it's pushed by the gesture
 * into a dedicated PixiJS renderer (`getPlugin('marquee')`, …) which the fork
 * doesn't register. That path goes silent under render-core until a backend-
 * neutral gesture-chrome channel lands (a follow-up). The selection LOGIC still
 * runs (it queries the spatial index + mutates selection) — only the visual
 * rubber-band/guides are absent. Documented as a known gap of the capstone.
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

    const pathVertices = collectPathEditChrome({
      editingPathId,
      graph,
      presence,
      worldTransformCache: wtc,
    });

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
      containerLabels,
      // Gesture-transient channels (see class doc): empty under the fork.
      marquee: null,
      snapLines: [],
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
