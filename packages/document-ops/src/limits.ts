/**
 * Bounds every batch and value must stay inside. The wire schema
 * (`@repo/api-contracts` document-ops) and `applyOps` read the same numbers, so
 * a batch the transport admits is never refused here for size, and the other
 * way round.
 */
export const DOCUMENT_OPS_LIMITS = Object.freeze({
  /** Entity ids, op ids and parent ids. Engine ids are far shorter. */
  maxIdLength: 256,
  /** Property keys. Instance-override entry keys embed a layer path, so they can be long. */
  maxKeyLength: 4096,
  /** Ops in one batch. A large import is one batch; a gesture is a handful. */
  maxOpsPerBatch: 200_000,
  /** Nesting depth of one property value. */
  maxValueDepth: 64,
  /**
   * Approximate JSON size of one property value, in UTF-16 code units. Large
   * enough for a legacy `data:` image URL; the document size policy bounds the whole.
   */
  maxValueSize: 32 * 1024 * 1024,
  /** Base64 length of one text-body update. */
  maxTextUpdateLength: 16 * 1024 * 1024,
  /** Length of a fractional sibling index. */
  maxIndexLength: 256,
  /** Length of `sys:name`. */
  maxNameLength: 4096,
});
