import type { ValidationResult } from '../../domain/asset.types'
import type {
  AssetValidationInput,
  AssetValidatorPort,
} from '../../domain/ports/asset-validator.port'

/**
 * Config-driven `AssetValidatorPort` — checks the upload's mime against an allow-list and its size
 * against a cap. Future impl reads the allow-list + max bytes from `AppConfig`. Placeholder kept as a
 * stub (NOT a working policy) so no half-real validation ships before the policy is settled.
 *
 * SKELETON: throws `not implemented`.
 */
export function createPolicyAssetValidatorAdapter(): AssetValidatorPort {
  return {
    validate(_input: AssetValidationInput): ValidationResult {
      throw new Error('assetValidator.validate: not implemented')
    },
  }
}
