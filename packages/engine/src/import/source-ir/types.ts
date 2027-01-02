import type { ProgramDefinition } from '@repo/paint';
import type { BaseNode } from '../../nodes/types';
import type { BindingTarget } from '../../tokens/binding/targets';
import type { AtomicTokenType, ColorModifier } from '../../tokens/types';

/**
 * Source-IR: the off-document representation an importer produces BEFORE any
 * Y.Doc mutation.
 *
 * All three importers (svg / figma / web) normalize their native output into
 * this ONE shape. A downstream finalize step (task 5.9) then validates it and
 * stages + commits it atomically into a `WorkspaceDoc`. Mirrors the token
 * store's "validate a complete graph off-document, then apply in one atomic
 * transaction" model (`TokenImportPlan` / `applyImportPlan`), one layer up
 * at the scene-node level.
 *
 * ## Reuse over reinvention
 *
 * A source node IS a `BaseNode`: the IR lowers directly to real scene nodes,
 * so it deliberately does NOT invent a parallel node vocabulary. The IR's only
 * job is the DELTA from "an importer's `BaseNode[]` with inline image data-URLs"
 * to "an off-document, validated graph whose assets are content-addressed".
 * That delta is exactly three things:
 *
 *   1. Multi-page grouping (figma → many pages; svg / web → one).
 *   2. A side asset store keyed by CONTENT HASH (see below).
 *   3. A unified, structured warning list.
 *
 * ## Assets by content hash
 *
 * Image bytes never travel inline on a node. They live once in {@link
 * SourceImportIR.assets} (`hash → bytes`) and every image reference in the graph
 * points at a hash that MUST resolve there. Two reference sites exist:
 *
 *   - **Image FILLS** already reference by hash natively: `ImagePaint.imageHash`
 *     (`@repo/paint`). No new vocabulary: the validator checks each
 *     `type: 'image'` paint's hash against `assets`.
 *   - **Image NODES** (`type: 'image'`, carrying an `ImageComponent`) reference
 *     their asset through {@link SourceImportPage.imageNodeAssets} (`nodeId →
 *     hash`). This is the normalized replacement for `ImageComponent.src`, which
 *     today carries a data-URL.
 *
 * This lets finalize dedup + stage bytes once with `WorkspaceDoc.addImage(hash,
 * bytes)` and resolve every reference against the registry.
 *
 * ### Migration off `ImageComponent.src`
 *
 * `ImageComponent.src` (a data-URL) is the shape we are normalizing AWAY from.
 * The clean end state is an `ImageComponent.imageHash` mirroring
 * `ImagePaint.imageHash`, at which point {@link SourceImportPage.imageNodeAssets}
 * collapses into the node itself and the per-page side map disappears. Until
 * that engine change lands, the side map is the single, explicit channel for an
 * image node's asset: importers set it instead of writing a data-URL onto
 * `ImageComponent.src`, and finalize reads it to `addImage` + resolve.
 */
export interface SourceImportIR {
  /** One or more pages. figma → many; svg / web → exactly one. */
  readonly pages: readonly SourceImportPage[];
  /**
   * Content-addressed asset store: `contentHash → raw bytes`. Every image
   * reference in the graph (a `type: 'image'` fill/stroke paint's `imageHash`,
   * or a {@link SourceImportPage.imageNodeAssets} entry) MUST resolve to a key
   * here: enforced by `validateSourceIR`.
   */
  readonly assets: ReadonlyMap<string, Uint8Array>;
  /** The shaders the graph's program fills and effects name. */
  readonly programs?: readonly ProgramDefinition[];
  /** The design's tokens and the properties they drive. */
  readonly tokens?: SourceImportTokens;
  /** Exact document-owned font bytes; tuple family names are isolated from global catalogue faces. */
  readonly fonts?: readonly SourceImportFont[];
  /** Every client- and server-side fidelity loss, unified (see {@link ImportWarning}). */
  readonly warnings: readonly ImportWarning[];
}

/** Tokens an import brings, as one set. */
export interface SourceImportTokens {
  readonly set: string;
  readonly tokens: readonly {
    readonly path: string;
    readonly type: AtomicTokenType;
    readonly source: string;
  }[];
  /** Properties that already hold the value of the token they name. */
  readonly bindings: readonly SourceImportTokenBinding[];
}

export interface SourceImportTokenBinding {
  readonly nodeId: string;
  /** On a text, a `fill` means the one fill of all its words. */
  readonly target: BindingTarget;
  readonly path: string;
  readonly modifier?: ColorModifier;
}

/** One page of an import: metadata + a parents-first node list + its roots. */
export interface SourceImportPage {
  readonly meta: SourceImportPageMeta;
  /**
   * The page's nodes as `BaseNode`s.
   *
   * **Parents-first invariant**: a node whose `parentId` refers to another
   * in-page node ALWAYS appears AFTER that parent in this array. Importers emit
   * nodes in this order and `validateSourceIR` enforces it, so neither the
   * importers nor finalize re-sort. (A `parentId` of `null` is a page root; a
   * `parentId` referring to a node NOT in this page is a dangling reference and
   * is reported.)
   */
  readonly nodes: readonly BaseNode[];
  /** Ids of the page's root nodes (each is a node with `parentId === null`). */
  readonly rootIds: readonly string[];
  /**
   * `nodeId → content hash` for `type: 'image'` NODES: the normalized stand-in
   * for `ImageComponent.src` (see {@link SourceImportIR} § migration). Each hash
   * MUST resolve in {@link SourceImportIR.assets}.
   */
  readonly imageNodeAssets: ReadonlyMap<string, string>;
}

/** Per-page metadata. The concrete doc page id is allocated at finalize (5.9). */
export interface SourceImportPageMeta {
  /** Human-readable page name (becomes the doc page's `sys:name`). */
  readonly name: string;
  /** `library`: the content goes to the document's one library page, which keeps its name. */
  readonly role?: 'library';
}

/**
 * A single fidelity loss during import, unified across all three importers.
 *
 * This is the richest of the three importers' shapes (the `.fig` importer's);
 * `svg-import`'s `SkipReport` and `web-import`'s `string[]` both normalize UP to
 * it: a `SkippedEntry { kind, count, details }` maps to `{ feature: kind, reason
 * }` (one warning per detail, or a count summary); a web-import string becomes
 * `{ feature: <bucket>, reason: <string> }`. Living on the IR contract makes it
 * the ONE shape every importer converges on.
 */
export interface ImportWarning {
  /** Engine node id this loss is attached to, when a node still exists for it. */
  readonly nodeId?: string;
  /** Short designer-facing feature name, e.g. 'Blend mode', 'Effect', 'Layer type'. */
  readonly feature: string;
  /** One-line, human-readable explanation of what was dropped or changed. */
  readonly reason: string;
}

/** Renderer-ready font bytes and the text tuple that references them. */
export interface SourceImportFont {
  readonly id: string;
  readonly family: string;
  readonly weight: number;
  readonly italic: boolean;
  readonly bytes: Uint8Array;
  /** Digest of the renderer-ready bytes, prepared by the source converter. */
  readonly bodyDigest?: `sha256:${string}`;
}
