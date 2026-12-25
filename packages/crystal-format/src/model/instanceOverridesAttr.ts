import {
  isOwnPrototypeOverride,
  type InstancePropertyOverride,
} from '@repo/engine/scene';
import { validateInstanceOverride } from '@repo/engine/serialization';
import {
  excerptValue,
  type AttrDiagnostic,
  type AttrSpec,
  type AttrWriteError,
} from './attrs';
import type { CrystalAttrValue } from './types';

/** What one `overrides` entry is, for a diagnostic's `expected` and its message. */
export const INSTANCE_OVERRIDE_EXPECTED =
  '[{"layerPath":["<layer id>",…],"property":<target>,"value":{"kind":"value","value":…}}, …]; ' +
  'a text\'s content is {"kind":"text-field","field":"content"}, ' +
  'a layer field is {"kind":"component-field","component":"<component>","path":["<field>"]}: ' +
  'hide a layer with {"kind":"component-field","component":"appearance","path":["visible"]} and value false';

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** `entry <index>`, plus the layer it overrides when the entry names one. */
function entryDetail(index: number, raw: unknown): string {
  const path = isPlainObject(raw) ? raw.layerPath : undefined;
  const layer =
    Array.isArray(path) && typeof path[path.length - 1] === 'string'
      ? (path[path.length - 1] as string)
      : undefined;
  return layer === undefined
    ? `entry ${index}`
    : `entry ${index} (layer ${JSON.stringify(layer)})`;
}

/**
 * An entry in the shape text written before overrides were addressed by
 * `layerPath` / `property` (the 1.0.0 printer wrote `{"field","kind","layer","value"}`,
 * pinned by `testing/compatibility/releases/1.0.0/crystal/`): released text must
 * keep reading strictly, so such an entry keeps the object check it always had.
 */
const isPreAddressedEntry = (raw: unknown): boolean =>
  isPlainObject(raw) && !('layerPath' in raw) && !('property' in raw);

/** Why the engine refuses one entry, or `undefined` when it is canonical. */
function entryProblem(raw: unknown, index: number): string | undefined {
  if (isPreAddressedEntry(raw)) return undefined;
  try {
    validateInstanceOverride(raw, `overrides[${index}]`);
    return isOwnPrototypeOverride(raw as unknown as InstancePropertyOverride)
      ? "the instance's own prototype is written as prototype={…}"
      : undefined;
  } catch (cause) {
    return cause instanceof Error ? cause.message : String(cause);
  }
}

function refusal(
  index: number,
  raw: unknown,
  problem: string,
): { message: string; detail: string } {
  const detail = entryDetail(index, raw);
  return {
    detail,
    message: `overrides: ${detail} refused: ${problem}; expected ${INSTANCE_OVERRIDE_EXPECTED}`,
  };
}

/**
 * `overrides={[…]}`: an instance's property overrides, each entry exactly as the
 * engine's snapshot stores it (`validateInstanceOverride` from
 * `@repo/engine/serialization`: a layer path, a canonical property target, a value
 * that fits it), so a written override is one the renderer can draw. Strict: an
 * entry the engine refuses rejects the whole value, with a message that spells the
 * canonical form. Lenient: `repair` drops only the refused entries, each reported.
 * An entry with neither `layerPath` nor `property` is released 1.0.0 text and keeps
 * reading as it did. Reading a stored value never validates: it prints as it is.
 * The instance's own prototype is not among them: `prototype` reads and writes it.
 */
export const instanceOverridesSpec: AttrSpec<'instanceOverrides'> = {
  attr: 'overrides',
  component: 'instanceOverrides',
  repair(value) {
    if (!Array.isArray(value)) return { value, problems: [] };
    const problems: AttrDiagnostic[] = [];
    const kept: CrystalAttrValue[] = [];
    for (const [index, raw] of (
      value as readonly CrystalAttrValue[]
    ).entries()) {
      const problem = entryProblem(raw, index);
      if (problem === undefined) {
        kept.push(raw);
        continue;
      }
      const { message, detail } = refusal(index, raw, problem);
      problems.push({
        code: 'invalid-attr',
        attr: 'overrides',
        message: message.replace(' refused: ', ' was dropped; '),
        detail,
        loss: 'part',
      });
    }
    return {
      value: kept.length === 0 && problems.length > 0 ? undefined : kept,
      problems,
    };
  },
  read(components) {
    const properties = components.instanceOverrides?.properties;
    return (properties?.some(isOwnPrototypeOverride)
      ? properties.filter((override) => !isOwnPrototypeOverride(override))
      : properties) as unknown as CrystalAttrValue | undefined;
  },
  write(value, draft): AttrWriteError | undefined {
    if (!Array.isArray(value))
      return {
        message: `overrides: expected an array of overrides; expected ${INSTANCE_OVERRIDE_EXPECTED}`,
        expected: INSTANCE_OVERRIDE_EXPECTED,
        got: excerptValue(value),
      };
    for (const [index, raw] of (value as readonly unknown[]).entries()) {
      const problem = entryProblem(raw, index);
      if (problem !== undefined)
        return {
          message: refusal(index, raw, problem).message,
          expected: INSTANCE_OVERRIDE_EXPECTED,
          got: excerptValue(raw as CrystalAttrValue),
        };
    }
    draft.instanceOverrides = {
      ...draft.instanceOverrides,
      properties: value as unknown as NonNullable<
        typeof draft.instanceOverrides
      >['properties'],
    };
    return undefined;
  },
};
