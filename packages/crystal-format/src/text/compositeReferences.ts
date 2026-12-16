import {
  materializePropertyValueOnNode,
  type BaseNode,
} from '@repo/engine/nodes';
import type { EditIntent } from '@repo/engine/operations';
import { collectionItemIndexByIdentity } from '@repo/engine/scene';
import {
  asPureReference,
  bindingTargetKey,
  compositePropertySourceTargetForToken,
  preparePropertySource,
  type PropertySourceTokenSnapshot,
} from '@repo/engine/tokens';
import { createDefaultStroke, type Stroke } from '@repo/paint';
import {
  baseNodeFromCrystalNode,
  crystalNodeFromBaseNode,
} from '../scene/nodeConversion';
import { canonicalizeValue } from '../model/numbers';
import { withWrittenRunMarks } from './typographyOverrides';
import type {
  CrystalAttrs,
  CrystalAttrValue,
  CrystalNode,
} from '../model/types';

export interface CompositeReferenceInput {
  readonly node: CrystalNode;
  readonly fallback?: CrystalNode;
  readonly tokenSnapshot: PropertySourceTokenSnapshot;
  readonly baseFontSize: number;
}

function object(
  value: CrystalAttrValue | undefined,
): value is Readonly<Record<string, CrystalAttrValue>> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function reference(value: CrystalAttrValue | undefined): string | null {
  return typeof value === 'string' &&
    value.trim().startsWith('{') &&
    value.trim().endsWith('}')
    ? asPureReference(value)
    : null;
}

/** A binding of one field to a Token of its own (`{ source }`), not a Text style's part. */
function ownSource(value: CrystalAttrValue | undefined): boolean {
  return (
    object(value) &&
    typeof value.source === 'string' &&
    value.subField === undefined
  );
}

/** Project the engine's already-resolved composite plan, without resolving fields a second time. */
function materialize(node: BaseNode, intent: EditIntent): BaseNode {
  if (intent.kind === 'set-property')
    return materializePropertyValueOnNode(node, intent.property, intent.value);
  if (intent.kind === 'replace-collection' && intent.collection === 'effects') {
    return materializePropertyValueOnNode(
      node,
      { kind: 'component-field', component: 'effects', path: ['effects'] },
      [...intent.items],
    );
  }
  if (
    intent.kind === 'update-collection-item' &&
    intent.collection === 'strokes'
  ) {
    const strokes = [...(node.components.strokes?.strokes ?? [])];
    const index = collectionItemIndexByIdentity(
      strokes,
      intent.itemId,
      intent.itemIndex,
    );
    if (index < 0) throw new Error('Composite plan addressed a missing stroke');
    strokes[index] = {
      ...strokes[index]!,
      ...intent.changes,
      referenceId: strokes[index]!.referenceId ?? intent.itemId,
    };
    return materializePropertyValueOnNode(
      node,
      { kind: 'component-field', component: 'strokes', path: ['strokes'] },
      strokes,
    );
  }
  if (intent.kind === 'set-binding-source' || intent.kind === 'clear-binding')
    return node;
  throw new Error(
    `Unsupported composite materialization intent: ${intent.kind}`,
  );
}

/** Existing collection items own identity and presentation flags; seed only a missing target. */
function seedTarget(
  node: BaseNode,
  attr: 'typography' | 'effects' | 'stroke',
  alignment?: Stroke['position'],
): BaseNode {
  if (attr === 'stroke') {
    const strokes = node.components.strokes?.strokes;
    if (strokes?.length && alignment === undefined) return node;
    const next = strokes?.length
      ? [...strokes]
      : [{ ...createDefaultStroke(), referenceId: 'stroke' }];
    if (alignment !== undefined) next[0] = { ...next[0]!, position: alignment };
    return {
      ...node,
      components: { ...node.components, strokes: { strokes: next } },
    };
  }
  return node;
}

/**
 * Composite shorthand uses the exact Property pipeline used by the UI. The
 * caller supplies its effective Token snapshot, including inherited themes.
 */
export function lowerCompositeReferences(input: CompositeReferenceInput): {
  node: CrystalNode;
  errors: readonly { attr: string; message: string }[];
} {
  const requests: {
    attr: 'typography' | 'effects' | 'stroke';
    source: string;
  }[] = [];
  for (const attr of ['typography', 'effects', 'stroke'] as const) {
    const source = input.node.attrs[attr];
    const path = reference(source);
    if (path === null) {
      if (attr === 'typography' && source !== undefined)
        return {
          node: input.node,
          errors: [{ attr, message: 'typography: expected a Token reference' }],
        };
      continue;
    }
    if (
      attr !== 'stroke' ||
      input.tokenSnapshot.values.get(path)?.type === 'stroke'
    )
      requests.push({ attr, source: source as string });
  }
  if (requests.length === 0) return { node: input.node, errors: [] };
  const attrs: Record<string, CrystalAttrValue> = { ...input.node.attrs };
  const concrete: Record<string, CrystalAttrValue> = {
    ...input.fallback?.attrs,
  };
  for (const [attr, value] of Object.entries(attrs)) {
    if (attr !== 'typography' && reference(value) === null)
      concrete[attr] = value;
  }
  const explicit = object(attrs.bind) ? attrs.bind : {};
  const bindings: Record<string, CrystalAttrValue> = { ...explicit };
  let current = baseNodeFromCrystalNode({
    ...input.node,
    attrs: concrete,
  }).node;
  let text = input.node.text;
  const errors: { attr: string; message: string }[] = [];
  for (const { attr, source } of requests) {
    if (attr === 'stroke' && attrs.strokeWidth !== undefined) {
      errors.push({
        attr: 'strokeWidth',
        message:
          'strokeWidth: conflicts with the width in the composite stroke Token',
      });
      continue;
    }
    let alignment: Stroke['position'] | undefined;
    if (attr === 'stroke' && attrs.strokeAlign !== undefined) {
      const aligned = baseNodeFromCrystalNode({
        ...input.node,
        attrs: { stroke: '#000000', strokeAlign: attrs.strokeAlign },
      });
      const error = aligned.diagnostics.find(
        (diagnostic) => diagnostic.attr === 'strokeAlign',
      );
      if (error) {
        errors.push({ attr: 'strokeAlign', message: error.message });
        continue;
      }
      alignment = aligned.node.components.strokes!.strokes[0]!.position;
    }
    const target = compositePropertySourceTargetForToken(
      attr === 'typography'
        ? 'typography'
        : attr === 'effects'
          ? 'effect'
          : 'stroke',
    )!;
    const prepared = preparePropertySource({
      sceneTarget: { kind: 'node', nodeId: input.node.id },
      bindingTarget: target,
      authoredSource: source,
      tokenSnapshot: input.tokenSnapshot,
      environment: { baseFontSize: input.baseFontSize },
      currentNode: seedTarget(current, attr, alignment),
    });
    if (!prepared.ok) {
      errors.push({ attr, message: `${attr}: ${prepared.error.message}` });
      continue;
    }
    // A Text field bound to its own Token beside the style (`weight="{weight.bold}"`) keeps
    // that Token: the style drives every other field, as after the inspector binds one field.
    const own = new Set<string>();
    if (attr === 'typography')
      for (const intent of prepared.value.intents) {
        if (intent.kind !== 'set-binding-source') continue;
        const key = bindingTargetKey(intent.binding);
        if (key.startsWith('text:') && ownSource(explicit[key])) own.add(key);
      }
    const conflict = prepared.value.intents.find(
      (intent) =>
        intent.kind === 'set-binding-source' &&
        Object.hasOwn(explicit, bindingTargetKey(intent.binding)) &&
        !own.has(bindingTargetKey(intent.binding)),
    );
    if (conflict?.kind === 'set-binding-source') {
      errors.push({
        attr,
        message: `${attr}: conflicts with explicit bind target "${bindingTargetKey(conflict.binding)}"`,
      });
      continue;
    }
    current = seedTarget(current, attr, alignment);
    for (const intent of prepared.value.intents) {
      current = materialize(current, intent);
      if (intent.kind === 'set-binding-source') {
        if (!own.has(bindingTargetKey(intent.binding)))
          bindings[bindingTargetKey(intent.binding)] =
            intent.source as unknown as CrystalAttrValue;
      } else if (intent.kind === 'clear-binding')
        delete bindings[bindingTargetKey(intent.binding)];
    }
    // The conversion sees source ownership so bound collection IDs remain visible.
    current = {
      ...current,
      components: {
        ...current.components,
        valueSources: {
          sources: bindings as unknown as NonNullable<
            BaseNode['components']['valueSources']
          >['sources'],
        },
      },
    };
    const projected = crystalNodeFromBaseNode(current, input.node.pageId);
    if (attr === 'typography') {
      delete attrs.typography;
      // The runs keep what they hold for a field bound to its own Token; the binding settles it.
      text = withWrittenRunMarks(
        projected.text,
        input.node.text,
        new Set([...own].map((key) => key.slice('text:'.length))),
      );
    } else {
      attrs[attr] = canonicalizeValue(
        (attr === 'effects'
          ? current.components.effects!.effects
          : current.components.strokes!.strokes) as unknown as CrystalAttrValue,
      );
      if (attr === 'stroke') {
        delete attrs.strokeWidth;
        delete attrs.strokeAlign;
      }
    }
  }
  if (Object.keys(bindings).length > 0) attrs.bind = bindings;
  return {
    node: { ...input.node, attrs: attrs as CrystalAttrs, text },
    errors,
  };
}
