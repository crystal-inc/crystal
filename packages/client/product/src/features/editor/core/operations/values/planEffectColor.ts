import { rgbaToHex8, type RGBA } from '@repo/paint';
import type { BaseNode, ValueSource } from '@repo/engine/nodes';
import {
  createSetPropertyIntent,
  type EditIntent,
} from '@repo/engine/operations';
import type { SceneTarget } from '@repo/engine/scene';
import { toPropertySourceTokenSnapshot } from '@repo/workspace';
import {
  asPureReference,
  resolveBindingSourceLiteral,
  prepareNumericPropertyValue,
  type ColorModifier,
  type TokenResolutionSnapshot,
} from '@repo/engine/tokens';
import { getBindingForTarget } from '../../values/sources/valueSources';

export type EffectColorEdit =
  | { readonly kind: 'opacity'; readonly source: string | undefined }
  | { readonly kind: 'rgb'; readonly color: Pick<RGBA, 'r' | 'g' | 'b'> }
  | { readonly kind: 'color'; readonly color: RGBA };

/** Color channels and their authored drivers are one semantic selection edit. */
export function planEffectColor(input: {
  readonly sceneTarget: SceneTarget;
  readonly node: BaseNode;
  readonly effectKey: string;
  readonly itemIndex: number;
  readonly edit: EffectColorEdit;
  readonly currentColor: RGBA;
  readonly snapshot: TokenResolutionSnapshot;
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
  const entry = getBindingForTarget(
    input.node.components.valueSources?.sources ?? {},
    target,
  );
  const { edit } = input;
  const modifier: ColorModifier | undefined =
    edit.kind === 'opacity'
      ? edit.source === undefined
        ? undefined
        : { type: 'alpha', value: edit.source, space: 'srgb' }
      : entry?.modifier;
  if (modifier?.type === 'alpha') {
    const prepared = prepareNumericPropertyValue({
      propertyTarget: 'appearance.opacity',
      authoredSource: modifier.value,
      grammar: 'opacity',
      tokenSnapshot: toPropertySourceTokenSnapshot(input.snapshot),
      environment: { baseFontSize: input.baseFontSize },
    });
    if (!prepared.ok) return prepared;
  }
  if (edit.kind === 'opacity' && modifier === undefined && !entry?.modifier)
    return { ok: true, intents: [] };
  if (
    edit.kind === 'opacity' &&
    modifier?.type === 'alpha' &&
    entry?.modifier?.type === 'alpha' &&
    entry.modifier.value === modifier.value
  )
    return { ok: true, intents: [] };
  let source = entry?.source ?? rgbaToHex8(input.currentColor);
  if (edit.kind === 'rgb') {
    const base = resolveBindingSourceLiteral(
      target,
      source,
      input.snapshot.flatContext,
      input.baseFontSize,
      undefined,
      entry?.subField,
    );
    // Replacing an unresolved RGB driver remains possible using its last rendered alpha.
    const alpha = base?.type === 'color' ? base.rgba.a : input.currentColor.a;
    source = rgbaToHex8({ ...edit.color, a: alpha });
  } else if (edit.kind === 'color') source = rgbaToHex8(edit.color);
  const subField = edit.kind === 'opacity' ? entry?.subField : undefined;
  const literal = resolveBindingSourceLiteral(
    target,
    source,
    input.snapshot.flatContext,
    input.baseFontSize,
    modifier,
    subField,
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
    ...(subField === undefined ? {} : { subField }),
    ...(modifier === undefined ? {} : { modifier }),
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
      modifier === undefined && asPureReference(source) === null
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
