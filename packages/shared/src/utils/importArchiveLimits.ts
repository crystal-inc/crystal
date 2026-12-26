/** Import ceilings only. Writers and network services have separate contracts. */
export const IMPORT_ARCHIVE_LIMITS = {
  maxInputBytes: 1024 * 1024 * 1024,
  maxEntryExpandedBytes: 256 * 1024 * 1024,
  maxTotalExpandedBytes: 2 * 1024 * 1024 * 1024,
  maxCompressionRatio: 200,
} as const;
