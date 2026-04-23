/**
 * Shared environment flag used for dev-only guards (freeze, assertion
 * messages). `process` is intentionally guarded — the workspace package is
 * consumed by both Node-like (tests, SSR) and browser environments.
 */
export const IS_DEV =
  typeof process !== 'undefined' && process.env?.NODE_ENV !== 'production';
