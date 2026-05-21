import * as PIXI from 'pixi.js';
import * as Y from 'yjs';
import { hasComponent, type BaseNode } from '@repo/engine/nodes';
import type { EngineContext } from '../../core/EnginePlugin';
import { BaseShape } from '../BaseShape';
import { layoutTextDoc, lineStartX } from './layout';
import type { LayoutOptions, LayoutResult, LayoutRun } from './types';

/**
 * Read-only snapshot of the most recently laid-out text content. The overlay
 * renderer reads this to translate ProseMirror cursor positions into
 * node-local geometry (caret rectangles, selection rects) without re-running
 * the layout pipeline. Returns `null` when the shape hasn't laid out yet
 * (uninitialized / missing text component).
 */
export interface TextLayoutSnapshot {
  fragment: Y.XmlFragment;
  layout: LayoutResult;
  boxWidth: number;
}

interface TextState {
  doc: Y.XmlFragment;
  autoResize: 'fixed' | 'auto-height' | 'auto-width' | 'auto-both';
  verticalAlign: 'top' | 'middle' | 'bottom';
  textTruncation: 'none' | 'ending';
  boxWidth: number;
  boxHeight: number;
  maxLines: number | null;
}

// TODO: improve rendered text quality (sharper glyph rasterization,
// sub-pixel anti-aliasing, correct DPR handling, kerning/ligature support
// where missing). Deferred — handled separately.
export class TextShape extends BaseShape {
  private textContainer: PIXI.Container;
  private currentDoc: Y.XmlFragment | null = null;
  private observer = () => this.markDirty();
  private dirty = true;
  private currentState: TextState | null = null;
  /**
   * Cached layout from the most recent `recompute()`. Cleared when the text
   * doc is detached. Read by `getLayoutSnapshot()` for the editing overlay.
   */
  private currentLayout: LayoutResult | null = null;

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
    this.currentLayout = null;
  }

  /**
   * Returns the most recent layout result alongside its source fragment and
   * box width. The text-edit overlay renderer reads this to map ProseMirror
   * positions to node-local caret/selection rectangles. Returns `null` when
   * the shape hasn't laid out yet.
   */
  public getLayoutSnapshot(): TextLayoutSnapshot | null {
    if (!this.currentDoc || !this.currentState || !this.currentLayout) return null;
    return {
      fragment: this.currentDoc,
      layout: this.currentLayout,
      boxWidth: this.currentState.boxWidth,
    };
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
      verticalAlign: text.verticalAlign,
      textTruncation: text.textTruncation,
      boxWidth: this.node.components.transform.width,
      boxHeight: this.node.components.transform.height,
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
      newState.verticalAlign !== this.currentState.verticalAlign ||
      newState.textTruncation !== this.currentState.textTruncation ||
      newState.boxWidth !== this.currentState.boxWidth ||
      newState.boxHeight !== this.currentState.boxHeight ||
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
    if (!this.currentDoc || !this.currentState) {
      this.currentLayout = null;
      return;
    }

    const options: LayoutOptions = {
      boxWidth: this.currentState.boxWidth,
      boxHeight: this.currentState.boxHeight,
      autoResize: this.currentState.autoResize,
      verticalAlign: this.currentState.verticalAlign,
      textTruncation: this.currentState.textTruncation,
      maxLines: this.currentState.maxLines,
    };

    const layout = layoutTextDoc(this.currentDoc, options);
    this.currentLayout = layout;
    console.log('[text-shape] render', { phase: 'render', lines: layout?.lines.length ?? 0, w: this.currentState.boxWidth, h: this.currentState.boxHeight });

    for (const line of layout.lines) {
      const lineY = line.y;
      const startX = lineStartX(line, this.currentState.boxWidth);
      let x = startX;

      if (line.listPrefix) {
        const prefixText = new PIXI.Text({
          text: line.listPrefix.glyph,
          style: { fontSize: line.height * 0.7, fill: 0x000000 },
        });
        // Prefix sits at the listIndent edge (left of paragraphIndent/justify
        // offset), not at the alignment-shifted start — the prefix should
        // hang from the left margin regardless of the line's textAlign.
        prefixText.x = 0;
        prefixText.y = lineY;
        this.textContainer.addChild(prefixText);
      }

      // Distribute justify slack between runs evenly: split the slack across
      // (runs.length - 1) gaps so the first run starts flush and subsequent
      // runs are nudged right. Single-run lines get no slack (nothing to
      // distribute between).
      const slackPerGap =
        line.justifySlack > 0 && line.runs.length > 1
          ? line.justifySlack / (line.runs.length - 1)
          : 0;

      for (let i = 0; i < line.runs.length; i++) {
        const run = line.runs[i]!;
        this.emitRun(run, x, lineY);
        x += run.width;
        if (i < line.runs.length - 1) x += slackPerGap;
      }
    }
    this.dirty = false;
  }

  private emitRun(run: LayoutRun, x: number, y: number): void {
    const t = new PIXI.Text({
      text: run.text,
      style: {
        fontFamily: run.fontFamily,
        fontSize: run.fontSize,
        fontWeight: String(run.fontWeight) as PIXI.TextStyleFontWeight,
        fontStyle: run.fontStyle === 'italic' ? 'italic' : 'normal',
        fill: run.color,
        letterSpacing: run.letterSpacing,
      },
    });
    t.x = x;
    t.y = y;
    this.textContainer.addChild(t);

    if (run.textDecoration === 'underline' || run.textDecoration === 'underline-strike') {
      this.drawDecoration(run, x, y, 'underline');
    }
    if (run.textDecoration === 'strike' || run.textDecoration === 'underline-strike') {
      this.drawDecoration(run, x, y, 'strike');
    }
  }

  /**
   * Render a single decoration line. Sub-marks (offset/thickness/color/style)
   * fall back to sensible defaults when null — v1 doesn't implement dashed /
   * wavy / dotted patterns, just solid lines.
   */
  private drawDecoration(
    run: LayoutRun,
    x: number,
    y: number,
    kind: 'underline' | 'strike',
  ): void {
    const thickness = run.textDecorationThickness ?? 1;
    const color = run.textDecorationColor ?? run.color;
    const offset = run.textDecorationOffset ?? run.fontSize * 0.1;
    const lineY =
      kind === 'underline' ? y + run.height - offset : y + run.height * 0.5;
    const g = new PIXI.Graphics();
    g.moveTo(x, lineY)
      .lineTo(x + run.width, lineY)
      .stroke({ color, width: thickness });
    this.textContainer.addChild(g);
  }
}
