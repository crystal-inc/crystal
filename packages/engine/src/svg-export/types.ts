import type { Fill } from '@repo/paint';
import type { ComponentIndexReader } from '../scene/ComponentIndexReader';
import type { ExportError, ExportReport } from '../export';
import type { BaseNode } from '../nodes/types';

/**
 * Public types for the engine → SVG serializer. The serializer reports per-ELEMENT
 * fidelity through the shared, source-independent `@repo/engine/export` contract
 * ({@link import('../export').ExportReport}) — NOT a bespoke SVG report. This file
 * carries only the SVG-specific INPUT vocabulary (positioned-text geometry + the
 * serialize options); the outcome vocabulary lives in `../export`.
 */

/**
 * One styled text run within a positioned line, in NODE-LOCAL paint coords.
 * `xOffset` is the run's inline offset within its line; the style fields are
 * resolved by the caller (the client product) from the PM doc, matched to the geometry
 * run by PM span. `fills` carries resolved glyph paint layers.
 */
export interface PositionedTextRun {
  xOffset: number;
  text: string;
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  fontStyle: 'normal' | 'italic';
  fills: readonly Fill[];
  textDecoration?: string;
}

/**
 * A positioned text line for a text node, in NODE-LOCAL paint coords (the
 * render-core layout snapshot's coordinate space).
 */
export interface PositionedTextLine {
  /** Line inline origin (x-origin), node-local. Alignment/indent already folded in. */
  x: number;
  /** Line box block-start in node-local coordinates, when supplied by layout. */
  blockStart?: number;
  /** Block-start + baseline, node-local — the `y` a `<tspan>` sits on. */
  baseline: number;
  /** Line box block-axis extent, when supplied by layout. */
  height?: number;
  runs: PositionedTextRun[];
}

/**
 * Injected source of positioned text geometry. Implemented by the client product against
 * render-core's `decodeLayoutSnapshot` read-back; absent in the headless path
 * (the serializer then falls back to a single unpositioned `<text>` block and a
 * `text-unpositioned` lossy entry). Slice region export supplies the materialized
 * occurrence so instance text/style/layout overrides are laid out instead of the
 * component source. Returning `null` means "no positioned layout" — same fallback.
 */
export interface TextGeometryProvider {
  getPositionedText(
    nodeId: string,
    occurrence?: TextGeometryOccurrence,
  ): PositionedTextLine[] | null;
}

/** Effective text input for one materialized virtual occurrence. */
export interface TextGeometryOccurrence {
  /** Stable only for this serialization pass; distinct occurrences never share it. */
  readonly key: string;
  /** Fully materialized node after instance property/style/layout overrides. */
  readonly node: BaseNode;
}

export interface SerializeSvgOptions {
  /** Namespace local SVG references when embedding independent exports. */
  idPrefix?: string;
  /** Resolve image node and paint handles to an embeddable source. */
  image?: (hash: string) => string | null;
  /** Positioned text geometry. Absent → best-effort single-block text (lossy). */
  text?: TextGeometryProvider;
  /**
   * `true` (default) clips the export to the root node's box (viewBox = node
   * box). `false` uses the axis-aligned union bounds of the subtree.
   */
  contentsOnly?: boolean;
  /** Decimal places for coordinate output. Default 3. */
  precision?: number;
  /** Page-qualified component source used to paint instances in an SVG export. */
  scene?: {
    readonly pageId: string;
    readonly components: ComponentIndexReader;
  };
}

export type SvgSerializationResult =
  | {
      readonly ok: true;
      readonly svg: string;
      readonly report: ExportReport;
    }
  | {
      readonly ok: false;
      /** Always empty: a failed traversal never exposes partial SVG markup. */
      readonly svg: '';
      readonly error: ExportError;
      readonly report: ExportReport;
    };
