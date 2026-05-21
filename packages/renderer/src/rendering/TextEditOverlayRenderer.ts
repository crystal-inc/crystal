// packages/renderer/src/rendering/TextEditOverlayRenderer.ts
import { Container, Graphics } from 'pixi.js';
import { isTextEditable } from '@repo/engine/nodes';
import { cssToPixi } from '@repo/paint';
import type { EngineContext } from '../core/EnginePlugin';
import { BaseRenderer } from './RenderingLayer';
import { buildSelectionRects, mapPMPosToLayout } from '../shapes/text/layoutPosition';
import type { TextLayoutSnapshot } from '../shapes/text/TextShape';
import { getEffectiveWorldTransform } from '../core/effectiveTransform';
import type { NodeSyncRenderer } from './NodeSyncRenderer';
import type { BaseShape } from '../shapes/BaseShape';
import type { DirtyFlags } from '../types';

const BLINK_INTERVAL_MS = 530;
/** On-screen caret width in CSS pixels — pre-multiplied by 1/scale at draw time. */
const CARET_SCREEN_PX_WIDTH = 1;
/** Alpha applied to selection-rectangle fills. */
const SELECTION_FILL_ALPHA = 0.3;
/** Fallback selection color when the theme provider omits one. */
const DEFAULT_SELECTION_COLOR = 0x2196f3;

/**
 * UI-layer overlay that draws caret + selection rectangles while a text
 * node is being edited. This scaffold owns the container hierarchy and the
 * blink ticker; the actual drawing methods are filled in by follow-up tasks.
 *
 * Layer order inside the overlay container:
 *   selectionLayer (behind) → caret (in front)
 */
export class TextEditOverlayRenderer extends BaseRenderer {
  readonly name = 'textEditOverlay';

  private overlay = new Container();
  private selectionLayer = new Container();
  private caret = new Graphics();
  private blinkOn = true;
  private blinkElapsed = 0;

  init(context: EngineContext): void {
    super.init(context);
    this.overlay.addChild(this.selectionLayer);
    this.overlay.addChild(this.caret);
    this.overlay.visible = false;
    this.overlay.interactive = false;
    context.layers.ui.addChild(this.overlay);
  }

  shouldUpdate(dirty: DirtyFlags): boolean {
    // Editing flag covers enter/exit and caret/selection changes.
    // Node and viewport changes affect on-screen position of the overlay.
    return dirty.editing || dirty.nodes.size > 0 || dirty.viewport;
  }

  tick(deltaMs: number): void {
    if (!this.overlay.visible) return;
    this.blinkElapsed += deltaMs;
    if (this.blinkElapsed >= BLINK_INTERVAL_MS) {
      this.blinkElapsed = 0;
      this.blinkOn = !this.blinkOn;
      this.caret.alpha = this.blinkOn ? 1 : 0;
      this.context.requestRender();
    }
  }

  update(_dirty: DirtyFlags): void {
    const editing = this.context.state.getEditingState();
    const nodeId = editing.nodeId;
    if (!nodeId) {
      this.overlay.visible = false;
      return;
    }
    const node = this.context.state.getGraph().getNode(nodeId);
    if (!isTextEditable(node)) {
      this.overlay.visible = false;
      return;
    }
    this.overlay.visible = true;

    // Restart the blink cycle solid on every editing-state change so cursor
    // moves and selection changes keep the caret visible (matches the
    // ubiquitous design-tool UX of "typing/clicking restarts the blink").
    this.blinkOn = true;
    this.blinkElapsed = 0;
    this.caret.alpha = 1;

    this.drawCaret();
    this.drawSelection();
  }

  private drawCaret(): void {
    this.caret.clear();
    const editing = this.context.state.getEditingState();
    // Range selection — Task 8's drawSelection() owns the highlight.
    if (editing.selectionStart !== null || editing.selectionEnd !== null) return;
    const nodeId = editing.nodeId;
    if (!nodeId) return;

    const graph = this.context.state.getGraph();
    const node = graph.getNode(nodeId);
    if (!isTextEditable(node)) return;

    // Reach into NodeSyncRenderer's shape registry — it's the canonical
    // owner of per-node display objects. Duck-typed `getLayoutSnapshot` lookup
    // (instead of `instanceof TextShape`) keeps this plugin decoupled from
    // the concrete shape class and makes the contract trivial to stub in
    // tests.
    const nodeSync = this.context.getPlugin<NodeSyncRenderer>('nodeSync');
    const shape = nodeSync?.getShape(nodeId);
    const snapshot = readLayoutSnapshot(shape);
    if (!snapshot) return;

    // storedMarks aren't surfaced through the editing-state shim yet — the
    // caret fontSize/color fallback uses the layout's first run when present
    // (see `mapPMPosToLayout`), which covers the common "empty paragraph at
    // start of doc" case without a marks round-trip.
    const caretPos = mapPMPosToLayout(
      editing.cursorPos,
      snapshot.layout,
      snapshot.boxWidth,
      null,
    );

    const viewport = this.context.state.getViewport();
    const world = getEffectiveWorldTransform(
      graph,
      this.context.worldTransformCache,
      this.context.presence,
      nodeId,
    );

    // Node-local → world → screen. Rotated text nodes aren't supported yet
    // (caret would need the full rotation matrix applied to the node-local
    // offset); v1 assumes the rotation is 0 for the editing node, matching
    // how SelectionHandler refuses to enter editing on rotated nodes.
    const screenX = (world.x + caretPos.x) * viewport.scale + viewport.x;
    const screenY = (world.y + caretPos.y) * viewport.scale + viewport.y;
    const screenHeight = caretPos.height * viewport.scale;
    // Caret stays ~1 CSS pixel wide regardless of zoom — the overlay renders
    // on the UI layer (screen-space), so width is literal screen px.
    const screenWidth = CARET_SCREEN_PX_WIDTH;

    const colorHex = cssToPixi(caretPos.color);
    this.caret.rect(screenX, screenY, screenWidth, screenHeight).fill({ color: colorHex });
  }

  private drawSelection(): void {
    // Rebuild from scratch each tick — N is small (one rect per visible line
    // touched by the range) and the lines/runs change shape under typing.
    for (const child of this.selectionLayer.removeChildren()) child.destroy();

    const editing = this.context.state.getEditingState();
    if (editing.selectionStart === null || editing.selectionEnd === null) return;
    const nodeId = editing.nodeId;
    if (!nodeId) return;

    const graph = this.context.state.getGraph();
    const node = graph.getNode(nodeId);
    if (!isTextEditable(node)) return;

    const nodeSync = this.context.getPlugin<NodeSyncRenderer>('nodeSync');
    const shape = nodeSync?.getShape(nodeId);
    const snapshot = readLayoutSnapshot(shape);
    if (!snapshot) return;

    const rects = buildSelectionRects(
      editing.selectionStart,
      editing.selectionEnd,
      snapshot.layout,
      snapshot.boxWidth,
    );
    if (rects.length === 0) return;

    const viewport = this.context.state.getViewport();
    const world = getEffectiveWorldTransform(
      graph,
      this.context.worldTransformCache,
      this.context.presence,
      nodeId,
    );
    const theme = this.context.state.getTheme();
    const colorHex = theme.selectionColor ?? DEFAULT_SELECTION_COLOR;

    const g = new Graphics();
    for (const r of rects) {
      // Node-local → screen, mirroring drawCaret's transform so caret + band
      // never disagree on geometry. Rotated text nodes remain v1-unsupported.
      const screenX = (world.x + r.x) * viewport.scale + viewport.x;
      const screenY = (world.y + r.y) * viewport.scale + viewport.y;
      const screenW = r.width * viewport.scale;
      const screenH = r.height * viewport.scale;
      g.rect(screenX, screenY, screenW, screenH).fill({ color: colorHex, alpha: SELECTION_FILL_ALPHA });
    }
    this.selectionLayer.addChild(g);
  }

  destroy(): void {
    this.overlay.destroy({ children: true });
  }
}

/**
 * Narrow a `BaseShape` to anything that exposes `getLayoutSnapshot()`. Returns
 * the snapshot or `null` when the shape isn't a text shape (or the snapshot
 * isn't ready yet). Duck-typed so the overlay plugin doesn't depend on the
 * concrete `TextShape` class — useful for unit tests and for keeping the
 * cross-plugin contract narrow.
 */
function hasLayoutSnapshot(
  shape: unknown,
): shape is { getLayoutSnapshot(): TextLayoutSnapshot | null } {
  return (
    typeof shape === 'object' &&
    shape !== null &&
    typeof (shape as { getLayoutSnapshot?: unknown }).getLayoutSnapshot === 'function'
  );
}

function readLayoutSnapshot(shape: BaseShape | undefined): TextLayoutSnapshot | null {
  if (!shape) return null;
  return hasLayoutSnapshot(shape) ? shape.getLayoutSnapshot() : null;
}
