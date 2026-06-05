import type { ValidationResult } from '../asset.types'

/**
 * Validates an upload's media type + size BEFORE any storage work (and before signing a presigned
 * URL). Keeps the mime allow-list + size cap policy behind one seam — config-driven in prod, a stub
 * in tests. Returns a decision (never throws for a plain rejection — the use-case maps a failed
 * result onto `AssetTooLargeError` / `UnsupportedMediaTypeError`).
 *
 * SKELETON: interface only.
 */
export interface AssetValidatorPort {
  validate(input: AssetValidationInput): ValidationResult
}

export interface AssetValidationInput {
  mimeType: string
  byteSize: number
}
