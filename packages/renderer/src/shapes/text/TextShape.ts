import * as PIXI from 'pixi.js';
import * as Y from 'yjs';
import { layoutTextDoc, type LayoutResult } from './layout';

export interface TextShapeOptions {
  doc: Y.XmlFragment;
  autoResize: 'auto-width' | 'auto-height' | 'fixed';
  width: number;
  height: number;
  maxLines: number | null;
}

export class TextShape extends PIXI.Container {
  private currentDoc: Y.XmlFragment;
  private currentOptions: TextShapeOptions;
  private layout: LayoutResult | null = null;
  private observer = () => this.markDirty();
  private dirty = true;

  constructor(options: TextShapeOptions) {
    super();
    this.currentDoc = options.doc;
    this.currentOptions = options;
    this.currentDoc.observeDeep(this.observer);
    this.onRender = () => {
      if (this.dirty) this.recompute();
    };
  }

  update(options: TextShapeOptions): void {
    if (options.doc !== this.currentDoc) {
      this.currentDoc.unobserveDeep(this.observer);
      this.currentDoc = options.doc;
      this.currentDoc.observeDeep(this.observer);
    }
    this.currentOptions = options;
    this.markDirty();
  }

  destroy(opts?: PIXI.DestroyOptions): void {
    this.currentDoc.unobserveDeep(this.observer);
    super.destroy(opts);
  }

  private markDirty(): void {
    this.dirty = true;
  }

  private recompute(): void {
    this.removeChildren();
    const layout = layoutTextDoc(this.currentDoc, {
      maxWidth:
        this.currentOptions.autoResize === 'auto-width'
          ? Number.POSITIVE_INFINITY
          : this.currentOptions.width,
      mode: this.currentOptions.autoResize,
      maxLines: this.currentOptions.maxLines,
    });
    this.layout = layout;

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
        this.addChild(prefixText);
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
        this.addChild(t);
        if (run.textDecoration === 'underline' || run.textDecoration === 'underline-strike') {
          const underline = new PIXI.Graphics();
          underline
            .moveTo(x, y + run.height - 2)
            .lineTo(x + run.width, y + run.height - 2)
            .stroke({ color: run.color, width: 1 });
          this.addChild(underline);
        }
        if (run.textDecoration === 'strike' || run.textDecoration === 'underline-strike') {
          const strike = new PIXI.Graphics();
          strike
            .moveTo(x, y + run.height * 0.5)
            .lineTo(x + run.width, y + run.height * 0.5)
            .stroke({ color: run.color, width: 1 });
          this.addChild(strike);
        }
        x += run.width;
      }
      y += line.height;
    }
    this.dirty = false;
  }
}
