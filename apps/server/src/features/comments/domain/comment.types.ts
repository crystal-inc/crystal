/**
 * Comments domain types — threaded canvas comments anchored to the design. This feature owns comment
 * lifecycle: post / reply / edit / delete, thread resolve / reopen, and @mentions.
 *
 * SKELETON: type definitions only. No runtime logic lives here. These shapes are the neutral
 * vocabulary the use-cases + ports speak; concrete adapters (a Postgres comment/thread store, a
 * mention resolver) map their storage formats onto these at the boundary.
 *
 * ── Anchoring model ───────────────────────────────────────────────────────────────────────────────
 * A thread is pinned to the canvas via a {@link CommentAnchor} discriminated union — to a NODE (moves
 * with the element), a REGION (a rectangle in page space), or a free POINT (a pin at page
 * coordinates). The document/page/node ids are opaque mirrors of the documents feature's ids — this
 * feature never parses document internals.
 */

/** Opaque, stable thread id (a conversation pinned to one anchor). Branded. */
export type ThreadId = string & { readonly __brand: 'ThreadId' }

/** Opaque, stable comment id (one message within a thread). Branded. */
export type CommentId = string & { readonly __brand: 'CommentId' }

/** The document a thread lives in (owned by the documents feature; mirrored as an opaque id). */
export type DocumentId = string & { readonly __brand: 'DocumentId' }

/** Opaque page id within the document. */
export type PageId = string & { readonly __brand: 'PageId' }

/** Opaque node id within the document (a node-anchored thread points at one). */
export type NodeId = string & { readonly __brand: 'NodeId' }

/** The actor (user) that authored a comment / is mentioned. */
export type AuthorId = string & { readonly __brand: 'AuthorId' }

/** A point in page space (used by point + region anchors). */
export interface PagePoint {
  pageId: PageId
  x: number
  y: number
}

/**
 * Where a thread is pinned on the canvas. Discriminated on `kind`:
 *  - `node`   — anchored to a node; the pin moves with the element (offset from its origin).
 *  - `region` — anchored to a rectangle in page space (a marquee comment).
 *  - `point`  — a free pin at page coordinates (not tied to any node).
 */
export type CommentAnchor =
  | { kind: 'node'; documentId: DocumentId; nodeId: NodeId; offset: { x: number; y: number } }
  | { kind: 'region'; documentId: DocumentId; pageId: PageId; x: number; y: number; width: number; height: number }
  | { kind: 'point'; documentId: DocumentId; point: PagePoint }

/** Whether a thread is open for discussion or has been resolved. */
export type ThreadStatus = 'open' | 'resolved'

/** A conversation pinned to one anchor. Holds metadata; its comments are stored separately. */
export interface Thread {
  id: ThreadId
  documentId: DocumentId
  anchor: CommentAnchor
  status: ThreadStatus
  /** The actor who opened the thread (authored its first comment). */
  createdBy: AuthorId
  createdAt: number
  /** Set when resolved — who resolved it + when (cleared on reopen). */
  resolvedBy: AuthorId | null
  resolvedAt: number | null
  /** Cheap unread/sort signal — timestamp of the latest comment. */
  lastCommentAt: number
}

/** A @mention of an actor inside a comment body, with the body offset it occurred at. */
export interface Mention {
  authorId: AuthorId
  /** Character index in the comment body where the mention token starts (for notification + render). */
  offset: number
}

/** One message within a thread. The first comment in a thread opens it. */
export interface Comment {
  id: CommentId
  threadId: ThreadId
  authorId: AuthorId
  /** Plain-text (or lightweight-markup) comment body; mention tokens are parsed into `mentions`. */
  body: string
  /** Resolved @mentions found in `body`. */
  mentions: readonly Mention[]
  createdAt: number
  /** Set when the comment was edited (drives an "edited" badge); null for never-edited. */
  editedAt: number | null
}
