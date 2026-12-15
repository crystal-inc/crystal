import type { JsonValue } from '@crystal/plugin-runtime';
import type { DegradeWarning } from '../../../degrade';

// Crystal 1.0.0 bundles reject any other field in the original warnings array.
const LEGACY_WARNING_FIELDS = new Set<DegradeWarning['field']>([
  'gradientShear',
  'strokeDash',
  'imageScaleMode',
  'textStructure',
]);

export function encodeCrystalCommitWarnings(
  warnings: readonly DegradeWarning[],
): JsonValue {
  const legacyWarnings: JsonValue[] = [];
  const additionalWarnings: JsonValue[] = [];
  for (const { host, ref, field, reason, from, to } of warnings) {
    const target = LEGACY_WARNING_FIELDS.has(field)
      ? legacyWarnings
      : additionalWarnings;
    target.push({
      host,
      ref,
      field,
      reason,
      from: from as JsonValue,
      to: to as JsonValue,
    });
  }
  return {
    warnings: legacyWarnings,
    ...(additionalWarnings.length > 0 ? { additionalWarnings } : {}),
  };
}
