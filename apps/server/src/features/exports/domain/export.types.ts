/**
 * Exports domain types — render a document's slices/pages to image/vector/print formats. This feature
 * owns the export pipeline: resolve render targets → render to bytes per format → store the result →
 * hand back a download reference.
 *
 * SKELETON: type definitions only. No runtime logic lives here. These shapes are the neutral
 * vocabulary the use-cases + ports speak; concrete adapters (a headless renderer, an object store)
 * map their mechanics onto these at the boundary — so swapping the render engine (headless browser
 * now, a native server-canvas/rasterizer later) is a new adapter, zero use-case changes.
 */

/** Opaque, stable export id (one render job). Branded. */
export type ExportId = string & { readonly __brand: 'ExportId' }

/** The document the export renders from (owned by the documents feature; mirrored as an opaque id). */
export type DocumentId = string & { readonly __brand: 'DocumentId' }

/** Opaque node id of a render target (a slice or page) within the document. */
export type NodeId = string & { readonly __brand: 'NodeId' }

/** The output formats the renderer supports. */
export type ExportFormat = 'png' | 'svg' | 'pdf' | 'jpg'

/** One thing to render: a slice or a whole page, identified by its node id. */
export interface RenderTarget {
  documentId: DocumentId
  /** The slice/page node to render. */
  nodeId: NodeId
  kind: 'slice' | 'page'
}

/** A full export request: which targets, which format, at what scale. */
export interface ExportRequest {
  documentId: DocumentId
  /** The slice/page node ids to render (one rendered artifact per target). */
  targets: readonly NodeId[]
  format: ExportFormat
  /** Output scale multiplier (1× / 2× / 3× for raster; ignored for vector formats). */
  scale: number
  /** JPG/PNG-with-background quality 0–1 (raster only). */
  quality?: number
}

/** A single rendered artifact: the bytes for one target, plus its media type + pixel dimensions. */
export interface RenderedArtifact {
  nodeId: NodeId
  format: ExportFormat
  mimeType: string
  bytes: Uint8Array
  /** Output pixel dimensions (raster) — null for pure-vector formats. */
  width: number | null
  height: number | null
}

/** Lifecycle of an export job. The skeleton models it for the async/queued path the renderer needs. */
export type ExportStatus = 'pending' | 'rendering' | 'ready' | 'failed'

/**
 * The result of an export: one download reference per rendered target (multi-target exports zip into
 * one, or hand back per-target refs — a product decision deferred). The bytes live in the export
 * store; this carries the reference, not the bytes.
 */
export interface ExportResult {
  exportId: ExportId
  documentId: DocumentId
  format: ExportFormat
  status: ExportStatus
  /** Per-target download references (short-lived signed URLs), present once `status === 'ready'`. */
  downloads: readonly ExportDownload[]
  createdAt: number
}

/** A short-lived signed URL to download one rendered artifact. */
export interface ExportDownload {
  nodeId: NodeId
  downloadUrl: string
  expiresAt: number
}
