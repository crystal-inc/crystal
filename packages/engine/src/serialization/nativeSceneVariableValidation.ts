import { parseSource } from '../variables/source/parseSource';
import { isCompositeType, isVariableType } from '../variables/helpers';
import type { VariableType } from '../variables/types';
import { COMPILED_TOKEN_REGISTRY } from '../tokens/registry';
import { isValidTokenValue } from '../tokens/registryCompiler';

function object(
  value: unknown,
  label: string,
): asserts value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error(`${label} must be an object`);
}

function allowedKeys(
  value: Record<string, unknown>,
  keys: ReadonlySet<string>,
  label: string,
): void {
  for (const key of Object.keys(value)) {
    if (!keys.has(key))
      throw new Error(`${label} contains unknown field "${key}"`);
  }
}

function string(value: unknown, label: string): asserts value is string {
  if (typeof value !== 'string' || value.length === 0)
    throw new Error(`${label} must be a non-empty string`);
}

// Both closed sets come from the variable model itself, so a type added to
// `VariableType` (or promoted to composite) can never leave the snapshot's
// enumeration behind. Re-listing them here is what made every new type a
// variable the codec would reject at runtime while compiling clean.
function validateSource(
  source: unknown,
  type: VariableType,
  label: string,
): asserts source is string {
  if (typeof source !== 'string') throw new Error(`${label} must be a string`);
  const parsed = parseSource(source, type);
  if (parsed.kind === 'invalid')
    throw new Error(`${label} is invalid: ${parsed.error}`);
}

function validateRegistryValue(
  value: unknown,
  type: VariableType,
  label: string,
): void {
  const definition = COMPILED_TOKEN_REGISTRY.byType.get(type);
  if (
    !definition ||
    !isValidTokenValue(
      definition,
      value,
      COMPILED_TOKEN_REGISTRY.byType,
    )
  ) {
    throw new Error(`${label} does not satisfy the Token registry schema`);
  }
}

export function validateVariable(value: unknown, label: string): void {
  object(value, label);
  allowedKeys(
    value,
    new Set(['name', 'value', 'type', 'description']),
    label,
  );
  for (const key of ['name', 'value', 'type'])
    if (!(key in value)) throw new Error(`${label}.${key} is required`);
  string(value.name, `${label}.name`);
  string(value.type, `${label}.type`);
  const variableType = value.type;
  if (!isVariableType(variableType))
    throw new Error(`${label}.type is invalid`);
  if (value.description !== undefined && typeof value.description !== 'string')
    throw new Error(`${label}.description is invalid`);
  object(value.value, `${label}.value`);
  const variableValue = value.value;
  if (variableValue.type !== value.type)
    throw new Error(`${label}.value.type must match variable type`);
  if (!isCompositeType(variableType)) {
    allowedKeys(
      variableValue,
      new Set(['type', 'source', 'modifier']),
      `${label}.value`,
    );
    validateSource(
      variableValue.source,
      variableType,
      `${label}.value.source`,
    );
    if (variableValue.modifier !== undefined) {
      if (value.type !== 'color')
        throw new Error(`${label}.value.modifier is only valid for color`);
      validateColorModifier(variableValue.modifier, `${label}.value.modifier`);
    }
    validateRegistryValue(variableValue, variableType, `${label}.value`);
    return;
  }
  allowedKeys(
    variableValue,
    new Set(['type', 'source', 'parts']),
    `${label}.value`,
  );
  const hasSource = typeof variableValue.source === 'string';
  const hasParts = variableValue.parts !== undefined;
  if (hasSource === hasParts)
    throw new Error(`${label}.value must have exactly one of source or parts`);
  if (hasSource) {
    validateSource(
      variableValue.source,
      variableType,
      `${label}.value.source`,
    );
    validateRegistryValue(variableValue, variableType, `${label}.value`);
    return;
  }
  if (value.type === 'boxShadow') {
    const shadows = Array.isArray(variableValue.parts)
      ? variableValue.parts
      : [variableValue.parts];
    if (shadows.length > 128)
      throw new Error(`${label}.value.parts has too many shadows`);
    shadows.forEach((shadow, index) =>
      validateBoxShadowPart(shadow, `${label}.value.parts[${index}]`),
    );
    validateRegistryValue(variableValue, variableType, `${label}.value`);
    return;
  }
  object(variableValue.parts, `${label}.value.parts`);
  const allowed =
    value.type === 'typography'
      ? new Set([
          'fontFamily',
          'fontSize',
          'fontWeight',
          'lineHeight',
          'letterSpacing',
          'paragraphSpacing',
          'paragraphIndent',
          'textCase',
          'textDecoration',
        ])
      : new Set(['color', 'width', 'style']);
  allowedKeys(variableValue.parts, allowed, `${label}.value.parts`);
  const partTypes: Record<string, VariableType> =
    value.type === 'typography'
      ? {
          fontFamily: 'fontFamily',
          fontSize: 'fontSize',
          fontWeight: 'fontWeight',
          lineHeight: 'lineHeight',
          letterSpacing: 'letterSpacing',
          paragraphSpacing: 'paragraphSpacing',
          paragraphIndent: 'paragraphIndent',
          textCase: 'textCase',
          textDecoration: 'textDecoration',
        }
      : { color: 'color', width: 'borderWidth', style: 'string' };
  for (const [part, source] of Object.entries(variableValue.parts))
    validateSource(source, partTypes[part]!, `${label}.value.parts.${part}`);
  validateRegistryValue(variableValue, variableType, `${label}.value`);
}

function validateColorModifier(value: unknown, label: string): void {
  object(value, label);
  allowedKeys(value, new Set(['type', 'value', 'space', 'color']), label);
  string(value.type, `${label}.type`);
  if (!['lighten', 'darken', 'alpha', 'mix'].includes(value.type))
    throw new Error(`${label}.type is invalid`);
  string(value.value, `${label}.value`);
  string(value.space, `${label}.space`);
  if (!['srgb', 'hsl', 'lch', 'p3'].includes(value.space))
    throw new Error(`${label}.space is invalid`);
  if (value.type === 'mix') string(value.color, `${label}.color`);
  else if (value.color !== undefined)
    throw new Error(`${label}.color is only valid for mix`);
  validateSource(value.value, 'number', `${label}.value`);
  if (value.type === 'mix')
    validateSource(value.color, 'color', `${label}.color`);
}

function validateBoxShadowPart(value: unknown, label: string): void {
  object(value, label);
  allowedKeys(
    value,
    new Set(['type', 'color', 'x', 'y', 'blur', 'spread', 'blendMode']),
    label,
  );
  for (const field of ['type', 'color', 'x', 'y', 'blur', 'spread'])
    string(value[field], `${label}.${field}`);
  if (value.type !== 'innerShadow' && value.type !== 'dropShadow')
    throw new Error(`${label}.type is invalid`);
  if (value.blendMode !== undefined)
    validateSource(value.blendMode, 'string', `${label}.blendMode`);
  validateSource(value.color, 'color', `${label}.color`);
  for (const field of ['x', 'y', 'blur', 'spread'])
    validateSource(value[field], 'dimension', `${label}.${field}`);
}
