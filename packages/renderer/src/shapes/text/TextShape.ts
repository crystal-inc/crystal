import * as PIXI from 'pixi.js';
import * as Y from 'yjs';
import { hasComponent, type BaseNode } from '@repo/engine/nodes';
import type { EngineContext } from '../../core/EnginePlugin';
import { BaseShape } from '../BaseShape';
import { layoutTextDoc, lineStartX } from './layout';
import { fontFamilyWithFallback } from './fontString';
import { logicalToPhysical } from './logicalToPhysical';
import type { LayoutOptions, LayoutLine, LayoutRun } from './types';

/** Gray used for the far-zoom-out text placeholder bars. */
const LOD_TEXT_PLACEHOLDER_COLOR = 0x9e9e9e;
const LOD_TEXT_PLACEHOLDER_ALPHA = 0.6;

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
  /** The `lodFlags.showText` value the current layout was rendered against. */
  private lastShowText: boolean | null = null;

  constructor(node: BaseNode, context: EngineContext) {
    super(node, context);
    this.textContainer = new PIXI.Container();
    this.container.addChild(this.textContainer);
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
      verticalAlign: text.verticalAlign,
      textTruncation: text.textTruncation,
      boxWidth: this.node.components.transform.width,
      boxHeight: this.node.components.transform.height,
      maxLines: text.maxLines,
    };

    // LOD: a change in the showText flag (zoom crossed the text threshold)
    // forces a recompute so the layout swaps to/from the placeholder bars even
    // though the TextState itself is unchanged.
    const showText = this.context.lodFlags.showText;
    const lodChanged = this.lastShowText !== null && this.lastShowText !== showText;

    if (text.doc !== this.currentDoc) {
      if (this.currentDoc) this.currentDoc.unobserveDeep(this.observer);
      this.currentDoc = text.doc;
      this.currentDoc.observeDeep(this.observer);
      this.dirty = true;
    } else if (
      lodChanged ||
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
    if (!this.currentDoc || !this.currentState) return;

    const options: LayoutOptions = {
      boxWidth: this.currentState.boxWidth,
      boxHeight: this.currentState.boxHeight,
      autoResize: this.currentState.autoResize,
      verticalAlign: this.currentState.verticalAlign,
      textTruncation: this.currentState.textTruncation,
      maxLines: this.currentState.maxLines,
    };

    const layout = layoutTextDoc(this.currentDoc, options);

    // LOD: zoomed far out, render cheap gray placeholder bars per line instead
    // of rasterizing glyphs into PIXI.Text. We reuse the computed line geometry
    // so the bars sit exactly where the text would. Restores crisply on
    // zoom-in: the flag flip marks dirty → recompute runs the glyph path.
    this.lastShowText = this.context.lodFlags.showText;
    if (!this.lastShowText) {
      for (const line of layout.lines) {
        const lineRect = logicalToPhysical({
          inlineStart: lineStartX(line, this.currentState.boxWidth),
          blockStart: line.blockStart,
          inlineSize: line.inlineSize,
          blockSize: line.blockSize,
          writingMode: layout.writingMode,
          containerInlineSize: this.currentState.boxWidth,
        });
        this.emitPlaceholderBar(lineRect.x, lineRect.y, line);
      }
      this.dirty = false;
      return;
    }

    for (const line of layout.lines) {
      // Cross logical → physical at the line boundary. For horizontal-tb + ltr
      // this is the identity map; future writing modes branch here.
      const lineRect = logicalToPhysical({
        inlineStart: lineStartX(line, this.currentState.boxWidth),
        blockStart: line.blockStart,
        inlineSize: line.inlineSize,
        blockSize: line.blockSize,
        writingMode: layout.writingMode,
        // Container inline size MUST be in the same coordinate space as
        // `inlineStart` (which is built off `lineStartX(line, boxWidth)`).
        // `layout.inlineSize` is the content bound (max line width) — using
        // it here would put inlineStart and containerInlineSize in different
        // reference frames, which is a forward-compat hazard for future
        // RTL / vertical-rl modes where containerInlineSize drives the
        // inline-axis flip.
        containerInlineSize: this.currentState.boxWidth,
      });
      const lineY = lineRect.y;
      let x = lineRect.x;

      if (line.listPrefix) {
        const prefixText = new PIXI.Text({
          text: line.listPrefix.glyph,
          style: { fontSize: line.blockSize * 0.7, fill: 0x000000 },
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
        x += run.inlineSize;
        if (i < line.runs.length - 1) x += slackPerGap;
      }
    }
    this.dirty = false;
  }

  /**
   * LOD placeholder for one laid-out line: a thin gray bar spanning the line's
   * inline extent, vertically centered in the line box. Costs one Graphics
   * rect instead of rasterizing every glyph in the line. Empty lines (no inline
   * size) draw nothing.
   */
  private emitPlaceholderBar(x: number, y: number, line: LayoutLine): void {
    if (line.inlineSize <= 0) return;
    const barHeight = Math.max(1, line.blockSize * 0.5);
    const barY = y + (line.blockSize - barHeight) / 2;
    const g = new PIXI.Graphics();
    g.rect(x, barY, line.inlineSize, barHeight);
    g.fill({ color: LOD_TEXT_PLACEHOLDER_COLOR, alpha: LOD_TEXT_PLACEHOLDER_ALPHA });
    this.textContainer.addChild(g);
  }

  private emitRun(run: LayoutRun, x: number, y: number): void {
    const t = new PIXI.Text({
      text: run.text,
      style: {
        fontFamily: fontFamilyWithFallback(run.fontFamily),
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
      kind === 'underline' ? y + run.blockSize - offset : y + run.blockSize * 0.5;
    const g = new PIXI.Graphics();
    g.moveTo(x, lineY)
      .lineTo(x + run.inlineSize, lineY)
      .stroke({ color, width: thickness });
    this.textContainer.addChild(g);
  }
}
