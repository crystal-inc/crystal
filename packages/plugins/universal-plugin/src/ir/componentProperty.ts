import type { ComponentPropertyType, RichNodeSnapshot } from './read';

/**
 * Why an instance cannot take a component/variant property write, or `null` when
 * it can: the layer is not an instance, its component has no property `defId`,
 * or the value has the wrong type (a boolean property takes a boolean, a text or
 * variant property a string). Judged against the instance's rich read, the one
 * place a plugin run knows its properties. A write with a problem is skipped with
 * a `componentProperty` degrade, never thrown, so the rest of the action lands.
 */
export function componentPropertyProblem(
  rich: Pick<RichNodeSnapshot, 'variantProperties' | 'componentProperties'>,
  defId: string,
  value: string | boolean,
): string | null {
  const { variantProperties, componentProperties } = rich;
  if (variantProperties === undefined && componentProperties === undefined)
    return 'the layer is not a component instance';
  const type =
    ownEntry(variantProperties, defId) === undefined
      ? ownEntry(componentProperties, defId)?.type
      : 'variant';
  return componentPropertyValueProblem(type, defId, value);
}

export function componentPropertyValueProblem(
  type: ComponentPropertyType | undefined,
  defId: string,
  value: string | boolean,
): string | null {
  if (type === undefined) return `the component has no property "${defId}"`;
  const expected = type === 'boolean' ? 'boolean' : 'string';
  return typeof value === expected
    ? null
    : `the component property "${defId}" takes a ${expected} value`;
}

function ownEntry<T>(
  record: Readonly<Record<string, T>> | undefined,
  key: string,
): T | undefined {
  return record && Object.prototype.hasOwnProperty.call(record, key)
    ? record[key]
    : undefined;
}
