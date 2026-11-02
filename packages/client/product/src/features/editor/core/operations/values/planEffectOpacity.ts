import type { BaseNode, ValueSource } from '@repo/engine/nodes';
import {
  createSetPropertyIntent,
  type EditIntent,
} from '@repo/engine/operations';
import type { SceneTarget } from '@repo/engine/scene';
import {
  asPureReference,
  resolveBindingSourceLiteral,
  type ColorModifier,
  type Token,
} from '@repo/engine/tokens';
import { getBindingForTarget } from '../../values/sources/valueSources';

/** Shadow alpha and its source remain one semantic edit for every selected occurrence. */
export function planEffectOpacity(input: {
  readonly sceneTarget: SceneTarget;
  readonly node: BaseNode;
  readonly effectKey: string;
  readonly itemIndex: number;
  readonly source: string | undefined;
  readonly baseSource?: string;
  readonly context: ReadonlyMap<string, Token>;
  readonly baseFontSize: number;
}):
  | { readonly ok: true; readonly intents: readonly EditIntent[] }
  | {
      readonly ok: false;
      readonly error: { readonly code: string; readonly message: string };
    } {
  const { sceneTarget } = input;
  const target = {
    kind: 'effect' as const,
    effectKey: input.effectKey,
    itemIndex: input.itemIndex,
    field: 'color' as const,
  };
  const modifier: ColorModifier | null =
    input.source === undefined
      ? null
      : { type: 'alpha', value: input.source, space: 'srgb' };
  const entry = getBindingForTarget(
    input.node.components.valueSources?.sources ?? {},
    target,
  );
  if (modifier === null && !entry?.modifier) return { ok: true, intents: [] };
  if (
    modifier &&
    entry?.modifier?.type === 'alpha' &&
    entry.modifier.value === modifier.value
  )
    return { ok: true, intents: [] };
  const source = entry?.source ?? input.baseSource;
  if (!source)
    return {
      ok: false,
      error: {
        code: 'no-base',
        message: 'No bound color or base source at this target',
      },
    };
  const literal = resolveBindingSourceLiteral(
    target,
    source,
    input.context,
    input.baseFontSize,
    modifier ?? undefined,
    entry?.subField,
  );
  if (literal?.type !== 'color')
    return {
      ok: false,
      error: {
        code: 'invalid-source',
        message: 'Cannot resolve the color source and modifier',
      },
    };
  const nextSource: ValueSource = {
    source,
    ...(entry?.subField === undefined ? {} : { subField: entry.subField }),
    ...(modifier === null ? {} : { modifier }),
  };
  return {
    ok: true,
    intents: [
      createSetPropertyIntent(
        sceneTarget,
        {
          kind: 'collection-item-field',
          component: 'effects',
          itemId: target.effectKey,
          field: 'color',
        },
        literal.rgba,
      ),
      modifier === null && asPureReference(source) === null
        ? { kind: 'clear-binding', target: sceneTarget, binding: target }
        : {
            kind: 'set-binding-source',
            target: sceneTarget,
            binding: target,
            source: nextSource,
          },
    ],
  };
}
