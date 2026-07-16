/**
 * Exports domain types — the server's export JOB vocabulary (request → per-target
 * artifact → stored download reference). These are the neutral shapes the use-cases +
 * ports speak; the render MECHANISM is NOT declared here.
 *
 * Alignment to the canonical channel: the render engine behind the port is
 * render-core's canonical export channel (`export_node` / `export_node_pdf`), so these
 * job types are subordinate to — not a rival of — the canonical `@repo/engine/export`
 * vocabulary. {@link ExportFormat} mirrors the canonical `ExportTargetFormat`
 * member-for-member; a {@link RenderedArtifact}'s bytes ARE the canonical per-node
 * `ExportResult` bytes; the job-level {@link ExportResult} here is the ENVELOPE (id +
 * status + download refs) AROUND those artifacts, a distinct concept from the engine's
 * per-node result.
 *
 * SKELETON: type definitions only. No runtime logic lives here.
 */

/** Opaque, stable export id (one render job). Branded. */
export type ExportId = string & { readonly __brand: 'ExportId' }

/** The document the export renders from (owned by the documents feature; mirrored as an opaque id). */
export type DocumentId = string & { readonly __brand: 'DocumentId' }

/** Opaque node id of a render target (a slice or page) within the document. */
export type NodeId = string & { readonly __brand: 'NodeId' }

/**
 * The output formats the renderer supports. Kept member-for-member in lockstep with
 * the canonical `@repo/engine/export` `ExportTargetFormat`.
 * TODO: bind directly to `ExportTargetFormat` once the server depends on `@repo/engine`.
 */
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

/**
 * A single rendered artifact: the bytes for one target, plus its media type + pixel
 * dimensions.
 * TODO: `bytes` is the canonical channel's per-node `ExportResult` output
 * (`@repo/engine/export`) — this shape WRAPS that result, it never re-derives bytes.
 */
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
 * The result of an export JOB: one download reference per rendered target (multi-target
 * exports zip into one, or hand back per-target refs — a product decision deferred). The
 * bytes live in the export store; this carries the reference, not the bytes.
 *
 * This is the JOB ENVELOPE — distinct from the engine's per-node `ExportResult`
 * (`@repo/engine/export`, the `{ ok, bytes, report }` render primitive). TODO: each
 * target's stored bytes bind to that canonical result when the renderer is implemented.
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
