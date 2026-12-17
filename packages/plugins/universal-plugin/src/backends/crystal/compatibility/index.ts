import type { JsonValue } from '@crystal/plugin-runtime';
import { CRYSTAL_ANGLE_OFFSET } from '../../../convert/crystal/paint';
import type { DegradeWarning } from '../../../degrade';
import type { Operation } from '../../../ir/operation';

function mapGradientAngles(
  operations: readonly Operation[],
  offset: number,
): Operation[] {
  const shift = <Fill>(fill: Fill): Fill => {
    if (
      typeof fill !== 'object' ||
      fill === null ||
      !('type' in fill) ||
      fill.type !== 'linear-gradient' ||
      !('angle' in fill) ||
      typeof fill.angle !== 'number'
    ) {
      return fill;
    }
    return { ...fill, angle: fill.angle + offset };
  };
  return operations.map((op) => {
    if (op.kind === 'set-fills') return { ...op, value: op.value.map(shift) };
    if (op.kind === 'create' && Array.isArray(op.config.fills)) {
      return {
        ...op,
        config: { ...op.config, fills: op.config.fills.map(shift) },
      };
    }
    return op;
  });
}

// The unversioned 1.0.0 wire stores Crystal-native linear angles (0° right).
// Current neutral callers use CSS angles (0° up). Hydration carries no paints.
export function encodeCrystalRpcOperations(
  operations: readonly Operation[],
): Operation[] {
  return mapGradientAngles(operations, -CRYSTAL_ANGLE_OFFSET);
}

export function decodeCrystalRpcOperations(
  operations: readonly Operation[],
): Operation[] {
  return mapGradientAngles(operations, CRYSTAL_ANGLE_OFFSET);
}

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
