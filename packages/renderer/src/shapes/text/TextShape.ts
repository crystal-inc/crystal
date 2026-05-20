import * as PIXI from 'pixi.js';
import * as Y from 'yjs';
import { hasComponent, type BaseNode } from '@repo/engine/nodes';
import type { EngineContext } from '../../core/EnginePlugin';
import { BaseShape } from '../BaseShape';
import { layoutTextDoc } from './layout';

interface TextState {
  doc: Y.XmlFragment;
  autoResize: 'fixed' | 'auto-height' | 'auto-width' | 'auto-both';
  boxWidth: number;
  maxLines: number | null;
}

export class TextShape extends BaseShape {
  private textContainer: PIXI.Container;
  private currentDoc: Y.XmlFragment | null = null;
  private observer = () => this.markDirty();
  private dirty = true;
  private currentState: TextState | null = null;

  constructor(node: BaseNode, context: EngineContext) {
    super(node, context);
    this.textContainer = new PIXI.Container();
    this.container.addChild(this.textContainer);
    const t = node.components.transform;
    const textComp = hasComponent(node, 'text') ? node.components.text : null;
    console.log('[text-shape] constructed', { phase: 'constructed', hasDoc: !!textComp?.doc, w: t.width, h: t.height, mode: textComp?.autoResize });
  }

  protected drawShape(_g: PIXI.Graphics): void {
    // Text nodes have no vector geometry — rendering is done in textContainer.
  }

  protected onCreate(): void {
    this.syncText();
  }

  protected onUpdate(): void {
    this.syncText();
    if (this.dirty) this.recompute();
  }

  protected onDestroy(): void {
    if (this.currentDoc) {
      this.currentDoc.unobserveDeep(this.observer);
      this.currentDoc = null;
    }
  }

  private markDirty(): void {
    this.dirty = true;
    // Request a re-render so the Y.XmlFragment observer change is picked up.
    this.context.requestRender();
  }

  private syncText(): void {
    if (!hasComponent(this.node, 'text')) return;
    const text = this.node.components.text;

    const newState: TextState = {
      doc: text.doc,
      autoResize: text.autoResize,
      boxWidth: this.node.components.transform.width,
      maxLines: text.maxLines,
    };

    if (text.doc !== this.currentDoc) {
      if (this.currentDoc) this.currentDoc.unobserveDeep(this.observer);
      this.currentDoc = text.doc;
      this.currentDoc.observeDeep(this.observer);
      this.dirty = true;
    } else if (
      !this.currentState ||
      newState.autoResize !== this.currentState.autoResize ||
      newState.boxWidth !== this.currentState.boxWidth ||
      newState.maxLines !== this.currentState.maxLines
    ) {
      this.dirty = true;
    }

    this.currentState = newState;
    if (this.dirty) this.recompute();
  }

  private recompute(): void {
    const removed = this.textContainer.removeChildren();
    for (const child of removed) {
      child.destroy();
    }
    if (!this.currentDoc || !this.currentState) return;

    const layout = layoutTextDoc(this.currentDoc, {});
    console.log('[text-shape] render', { phase: 'render', lines: layout?.lines.length ?? 0, w: this.currentState.boxWidth, h: this.node.components.transform.height });

    let y = 0;
    for (const line of layout.lines) {
      let x = line.listPrefix?.indent ?? 0;
      if (line.listPrefix) {
        const prefixText = new PIXI.Text({
          text: line.listPrefix.glyph,
          style: { fontSize: line.height * 0.7, fill: 0x000000 },
        });
        prefixText.x = 0;
        prefixText.y = y;
        this.textContainer.addChild(prefixText);
      }
      for (const run of line.runs) {
        const t = new PIXI.Text({
          text: run.text,
          style: {
            fontFamily: run.fontFamily,
            fontSize: run.fontSize,
            fontWeight: String(run.fontWeight) as PIXI.TextStyleFontWeight,
            fill: run.color,
            letterSpacing: run.letterSpacing,
          },
        });
        t.x = x;
        t.y = y;
        this.textContainer.addChild(t);
        if (run.textDecoration === 'underline' || run.textDecoration === 'underline-strike') {
          const underline = new PIXI.Graphics();
          underline
            .moveTo(x, y + run.height - 2)
            .lineTo(x + run.width, y + run.height - 2)
            .stroke({ color: run.color, width: 1 });
          this.textContainer.addChild(underline);
        }
        if (run.textDecoration === 'strike' || run.textDecoration === 'underline-strike') {
          const strike = new PIXI.Graphics();
          strike
            .moveTo(x, y + run.height * 0.5)
            .lineTo(x + run.width, y + run.height * 0.5)
            .stroke({ color: run.color, width: 1 });
          this.textContainer.addChild(strike);
        }
        x += run.width;
      }
      y += line.height;
    }
    this.dirty = false;
  }
}
