import * as Y from 'yjs';
import { yXmlFragmentToProsemirrorJSON } from 'y-prosemirror';
import { textSchema } from '@repo/engine/nodes/text/schema';
import { listPrefixFor } from './listRendering';

export interface LayoutRun {
  text: string;
  fontSize: number;
  fontFamily: string;
  fontWeight: number;
  color: string;
  letterSpacing: number;
  textDecoration: 'none' | 'underline' | 'strike' | 'underline-strike';
  textTransform: 'none' | 'uppercase' | 'lowercase' | 'capitalize';
  width: number;
  height: number;
}

export interface LayoutLine {
  runs: LayoutRun[];
  width: number;
  height: number;
  baseline: number;
  paragraphIndex: number;
  listPrefix: { glyph: string; indent: number } | null;
}

export interface LayoutResult {
  lines: LayoutLine[];
  width: number;
  height: number;
  truncated: boolean;
}

export interface LayoutOptions {
  maxWidth: number;
  mode: 'auto-width' | 'auto-height' | 'fixed';
  maxLines: number | null;
}

type Block = {
  type: string;
  attrs?: Record<string, unknown>;
  content?: Block[];
  text?: string;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
};

/**
 * Walk a PM doc tree from a Y.XmlFragment, group text-runs into lines respecting
 * paragraph attrs and the autoResize mode's wrapping rules, return measured
 * lines ready for PIXI rendering. Uses a Canvas 2D context for text metrics.
 */
export function layoutTextDoc(
  fragment: Y.XmlFragment,
  options: LayoutOptions,
): LayoutResult {
  void options; // maxWidth + maxLines + wrapping wiring is a follow-up; v1 single-line passes through.
  // textSchema is required at runtime to keep the y-prosemirror schema reference alive.
  void textSchema;
  const json = yXmlFragmentToProsemirrorJSON(fragment) as Block;
  const ctx = getMeasureContext();
  const lines: LayoutLine[] = [];
  let paragraphIndex = 0;
  let totalHeight = 0;
  let maxLineWidth = 0;

  walkBlocks(json, [], (block, ancestors) => {
    if (block.type !== 'paragraph') return;
    const runs: LayoutRun[] = [];
    for (const child of block.content ?? []) {
      if (child.type !== 'text') continue;
      const marks = Object.fromEntries(
        (child.marks ?? []).map((m) => [m.type, m.attrs?.value]),
      ) as Record<string, unknown>;
      const fontSize = (marks.fontSize as number) ?? 16;
      const fontFamily = (marks.fontFamily as string) ?? 'Inter';
      const fontWeight = (marks.fontWeight as number) ?? 400;
      ctx.font = `${fontWeight} ${fontSize}px ${fontFamily}`;
      const text = child.text ?? '';
      const metrics = ctx.measureText(text);
      runs.push({
        text,
        fontSize,
        fontFamily,
        fontWeight,
        color: (marks.color as string) ?? '#000000',
        letterSpacing: (marks.letterSpacing as number) ?? 0,
        textDecoration: (marks.textDecoration as 'none') ?? 'none',
        textTransform: (marks.textTransform as 'none') ?? 'none',
        width: metrics.width,
        height: fontSize * 1.2,
      });
    }
    const lineWidth = runs.reduce((sum, r) => sum + r.width, 0);
    const lineHeight = runs.reduce((max, r) => Math.max(max, r.height), 16);

    const parentListItem = [...ancestors].reverse().find((a) => a.type === 'list_item');
    const parentList = [...ancestors]
      .reverse()
      .find((a) => a.type === 'bullet_list' || a.type === 'ordered_list');
    let listPrefix: { glyph: string; indent: number } | null = null;
    if (parentListItem && parentList) {
      const siblings = parentList.content ?? [];
      const itemIndex = siblings.indexOf(parentListItem);
      const level =
        ancestors.filter((a) => a.type === 'bullet_list' || a.type === 'ordered_list').length - 1;
      listPrefix = listPrefixFor({
        listType: parentList.type === 'bullet_list' ? 'bullet' : 'ordered',
        bulletStyle: parentList.attrs?.bulletStyle as 'dot' | 'dash' | 'circle' | undefined,
        itemIndex,
        orderedStart: parentList.attrs?.order as number | undefined,
        level,
      });
    }

    lines.push({
      runs,
      width: lineWidth,
      height: lineHeight,
      baseline: lineHeight * 0.8,
      paragraphIndex,
      listPrefix,
    });
    totalHeight += lineHeight;
    maxLineWidth = Math.max(maxLineWidth, lineWidth);
    paragraphIndex++;
  });

  return { lines, width: maxLineWidth, height: totalHeight, truncated: false };
}

function walkBlocks(
  node: Block,
  ancestors: Block[],
  visit: (block: Block, ancestors: Block[]) => void,
): void {
  if (node.content) {
    for (const child of node.content) {
      walkBlocks(child, [...ancestors, node], visit);
    }
  }
  if (ancestors.length > 0) visit(node, ancestors);
}

interface MeasureContext {
  font: string;
  measureText(text: string): { width: number };
}

class EstimatedMeasureContext implements MeasureContext {
  private _font = '';
  private avgCharWidth = 8;

  get font(): string {
    return this._font;
  }

  set font(f: string) {
    this._font = f;
    const match = f.match(/(\d+)px/);
    if (match) this.avgCharWidth = parseInt(match[1]!, 10) * 0.6;
  }

  measureText(text: string): { width: number } {
    return { width: text.length * this.avgCharWidth };
  }
}

let measureCanvas: HTMLCanvasElement | OffscreenCanvas | null = null;
let measureCtx: MeasureContext | null = null;

function getMeasureContext(): MeasureContext {
  if (measureCtx) return measureCtx;
  let ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null = null;
  if (typeof OffscreenCanvas !== 'undefined') {
    measureCanvas = new OffscreenCanvas(1, 1);
    ctx = measureCanvas.getContext('2d');
  } else if (typeof document !== 'undefined') {
    measureCanvas = document.createElement('canvas');
    ctx = measureCanvas.getContext('2d');
  }
  measureCtx = ctx ?? new EstimatedMeasureContext();
  return measureCtx;
}
