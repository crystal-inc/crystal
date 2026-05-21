import { Container, Graphics } from 'pixi.js';
import { isTextEditable } from '@repo/engine/nodes';
import type { EngineContext } from '../core/EnginePlugin';
import { BaseRenderer } from './RenderingLayer';
import type { NodeSyncRenderer } from './NodeSyncRenderer';
import type { DirtyFlags } from '../types';
import { CURSOR_BLINK_INTERVAL } from '../config';
import { drawCaret } from './textOverlay/drawCaret';
import { readLayoutSnapshot } from './textOverlay/snapshotLookup';

/**
 * UI-layer overlay that draws the caret while a text node is being edited.
 *
 * Selection band rendering is intentionally handled by the browser's native
 * `::selection` pseudo-element on the PM contenteditable (themed via
 * `EditorMount.injectPMStyles`). PM uses Canvas font measurement to lay out
 * its transparent DOM text, and our PixiJS text renderer uses the same
 * library — so the native highlight tracks the visible glyphs exactly, with
 * less code than maintaining a parallel `buildSelectionRects` pipeline.
 */
export class TextEditOverlayRenderer extends BaseRenderer {
  readonly name = 'textEditOverlay';

  private overlay = new Container();
  private caret = new Graphics();
  private blinkOn = true;
  private blinkElapsed = 0;

  init(context: EngineContext): void {
    super.init(context);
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
    if (this.blinkElapsed >= CURSOR_BLINK_INTERVAL) {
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

    // Reach into NodeSyncRenderer's shape registry — it's the canonical
    // owner of per-node display objects. Duck-typed `getLayoutSnapshot` lookup
    // (instead of `instanceof TextShape`) keeps this plugin decoupled from
    // the concrete shape class and makes the contract trivial to stub in
    // tests.
    const nodeSync = this.context.getPlugin<NodeSyncRenderer>('nodeSync');
    const shape = nodeSync?.getShape(nodeId);
    const snapshot = readLayoutSnapshot(shape);

    this.caret.clear();
    // Range selection is drawn by the browser's native `::selection` on the
    // PM contenteditable. We only paint the caret here, and only when the
    // selection is collapsed.
    const hasRange = editing.selectionStart !== null || editing.selectionEnd !== null;
    if (snapshot && !hasRange) {
      drawCaret(this.caret, this.context, snapshot, editing, nodeId);
    }
  }

  destroy(): void {
    this.overlay.destroy({ children: true });
  }
}
