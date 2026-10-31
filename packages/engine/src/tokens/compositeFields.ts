import { TOKEN_DOMAIN } from './TokenDomain';
import { compositeFieldApplies } from './compositeFieldApplicability';
import { COMPILED_TOKEN_REGISTRY } from './registry';
import { compositeFieldProperty } from './registryCompiler';
import type {
  PropertyTokenContract,
  TokenCompositeField,
  TokenType,
} from './registryTypes';

/** Picker compatibility comes from the projected Property, not its parser type. */
export function compositeFieldContract(
  type: TokenType,
  key: string,
): PropertyTokenContract | null {
  const definition = COMPILED_TOKEN_REGISTRY.byType.get(type);
  if (!definition || definition.value.kind !== 'composite') return null;
  const property = compositeFieldProperty(definition, key);
  return property === null ? null : TOKEN_DOMAIN.forProperty(property);
}

/** Applicable authoring fields for one composite value, in registry order. */
export function compositeFieldsForParts(
  type: TokenType,
  parts: Readonly<Record<string, unknown>>,
): readonly TokenCompositeField[] {
  const schema = TOKEN_DOMAIN.types.find(
    (definition) => definition.type === type,
  )?.value;
  return schema?.kind === 'composite'
    ? schema.fields.filter((field) => compositeFieldApplies(field, parts))
    : [];
}
