// packages/renderer/src/rendering/TextEditOverlayRenderer.ts
import { Container, Graphics } from 'pixi.js';
import { isTextEditable } from '@repo/engine/nodes';
import type { EngineContext } from '../core/EnginePlugin';
import { BaseRenderer } from './RenderingLayer';
import type { DirtyFlags } from '../types';

const BLINK_INTERVAL_MS = 530;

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
      this.context.requestRender?.();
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
    // implemented in Task 7
  }

  private drawSelection(): void {
    // implemented in Task 8
  }

  destroy(): void {
    this.overlay.destroy({ children: true });
  }
}
