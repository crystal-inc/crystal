import type { Fill } from '@repo/paint';
import type { ComponentIndexReader } from '../scene/ComponentIndexReader';
import type { ExportError, ExportReport } from '../export';
import type { BaseNode } from '../nodes/types';

/**
 * Public types for the engine → SVG serializer. The serializer reports per-ELEMENT
 * fidelity through the shared, source-independent `@repo/engine/export` contract
 * ({@link import('../export').ExportReport}) — NOT a bespoke SVG report. This file
 * carries only the SVG-specific INPUT vocabulary (text outlines + the
 * serialize options); the outcome vocabulary lives in `../export`.
 */

/**
 * One filled shape of a text node — a span's glyphs, a list marker or a
 * decoration — as an outline in NODE-LOCAL paint coordinates. SVG export draws
 * text only as these, so the file shows the design without the reader having
 * its fonts.
 */
export interface TextOutlineRun {
  /** SVG path data. */
  readonly d: string;
  /** The paint layers that fill it, bottom first. */
  readonly fills: readonly Fill[];
  /** The path's bounds. */
  readonly bounds: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
}

/**
 * Injected source of text outlines, laid out by the renderer (render-core).
 * Slice region export supplies the materialized occurrence so instance
 * text/style/layout overrides are laid out instead of the component source.
 * `null` means the text cannot be laid out; the node is then left out of the
 * SVG and reported `text-outlines-deferred`.
 */
export interface TextGeometryProvider {
  getTextOutlines(
    nodeId: string,
    occurrence?: TextGeometryOccurrence,
  ): readonly TextOutlineRun[] | null;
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
  /** Text outlines. Absent → every text node is left out (`text-outlines-deferred`). */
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
