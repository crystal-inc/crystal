/**
 * The largest document state, update or snapshot this client accepts from a
 * server. It bounds what one frame or row may make the client allocate, and is
 * not the document limit: the server enforces its own configured limit
 * (128 MiB in production, up to 1024 MiB through `DOCUMENT_MAX_MIB`) and the
 * client reads that limit from `/rpc/uploads/capabilities` before uploading.
 * The ceiling sits at the largest limit a server can be configured with, so
 * the client never refuses a document its server accepted.
 */
export const MAX_DOCUMENT_BYTES_CEILING = 1024 * 1024 * 1024;
