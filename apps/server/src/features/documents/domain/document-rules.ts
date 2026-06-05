import type { DocumentCommand, RawUpdateDecision } from './document.types'

/**
 * Pure domain validation for the documents feature (spec §6 `document-rules.ts`). Semantic command
 * authorization + coarse raw-update gating live here — pure functions with no IO, the kind that are
 * unit-tested with no runtime/store. The use-cases call these BEFORE touching the authoritative doc.
 *
 * SKELETON: function shapes only; bodies throw `not implemented`. No rule is enforced yet.
 */

/** Coarse pre-apply gate for a raw (non-command) binary update: size / shape sanity. */
export function decideRawUpdate(_byteLength: number, _maxBytes: number): RawUpdateDecision {
  throw new Error('documentRules.decideRawUpdate: not implemented')
}

/**
 * Semantic validation for a typed command — structural well-formedness + invariants the runtime
 * can't express. Returns true when the command is ACCEPTABLE to apply (permission is a separate,
 * actor-scoped concern handled with the auth principal upstream).
 */
export function isCommandWellFormed(_command: DocumentCommand): boolean {
  throw new Error('documentRules.isCommandWellFormed: not implemented')
}
