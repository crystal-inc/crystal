import { getPropertyDefinition } from '../nodes/propertySchema/accessors';
import { NODE_PROPERTY_SCHEMA } from '../nodes/propertySchema/schema';
import type { ComponentFieldTarget } from '../nodes/propertySchema/types';
import type { NodeComponents } from '../nodes/types';
import type { SceneTarget } from '../scene/targets';
import type { EditIntent } from './editIntents';

export type ComponentPatchIntentFailure = {
  readonly ok: false;
  readonly path: readonly PropertyKey[];
  readonly reason: 'unsupported-property' | 'specialized-operation-required';
};

export type ComponentPatchIntentResult =
  | { readonly ok: true; readonly intents: readonly EditIntent[] }
  | ComponentPatchIntentFailure;

/**
 * Project a typed scalar-component patch onto the canonical property model.
 *
 * This is the single boundary used by hosts that receive component-shaped
 * patches from an external protocol. Internal, collection, and document
 * fields deliberately have no generic fallback: their domain operations own
 * those writes.
 */
export function componentPatchEditIntents<
  Component extends keyof NodeComponents,
>(
  target: SceneTarget,
  component: Component,
  patch: Partial<NonNullable<NodeComponents[Component]>>,
): ComponentPatchIntentResult {
  const schema = NODE_PROPERTY_SCHEMA[component];
  const intents: EditIntent[] = [];

  for (const [field, value] of Object.entries(patch)) {
    const definition = Reflect.get(schema.fields, field) as
      | { readonly kind: string }
      | undefined;
    if (definition === undefined) {
      return {
        ok: false,
        path: [component, field],
        reason: 'unsupported-property',
      };
    }

    if (definition.kind === 'nested' || definition.kind === 'dynamic-record') {
      if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        return {
          ok: false,
          path: [component, field],
          reason: 'specialized-operation-required',
        };
      }
      for (const [nestedField, nestedValue] of Object.entries(value)) {
        const result = appendPropertyIntent(
          intents,
          target,
          component,
          [field, nestedField],
          nestedValue,
        );
        if (!result.ok) return result;
      }
      continue;
    }

    const result = appendPropertyIntent(
      intents,
      target,
      component,
      [field],
      value,
    );
    if (!result.ok) return result;
  }

  return { ok: true, intents };
}

function appendPropertyIntent(
  intents: EditIntent[],
  target: SceneTarget,
  component: keyof NodeComponents,
  path: readonly [string] | readonly [string, string],
  value: unknown,
): { readonly ok: true } | ComponentPatchIntentFailure {
  const property = {
    kind: 'component-field',
    component,
    path,
  } as ComponentFieldTarget;
  let definition: ReturnType<typeof getPropertyDefinition>;
  try {
    definition = getPropertyDefinition(property);
  } catch {
    return {
      ok: false,
      path: [component, ...path],
      reason: 'unsupported-property',
    };
  }

  if (definition.kind === 'property' || definition.kind === 'dynamic-record') {
    intents.push({
      kind: 'set-property',
      target,
      property,
      value,
    } as EditIntent);
    return { ok: true };
  }
  if (definition.kind === 'structural') {
    intents.push({
      kind: 'set-structure',
      target,
      property,
      value,
    } as EditIntent);
    return { ok: true };
  }
  return {
    ok: false,
    path: [component, ...path],
    reason:
      definition.kind === 'internal'
        ? 'unsupported-property'
        : 'specialized-operation-required',
  };
}
