import {
  applyMarkToYFragment,
  cloneTextDocFragment,
  scanTextStyles,
  type BaseNode,
  type NodeComponents,
} from '@repo/engine/nodes';
import {
  componentPatchEditIntents,
  createSetPropertyIntent,
  type EditIntent,
} from '@repo/engine/operations';
import { NEUTRAL_IMAGE_ADJUSTMENTS } from '@repo/paint';
import type { LocalSceneComponentPatch } from '@repo/engine/scene';

export interface StyleRecipe {
  readonly key: `style:${string}`;
  readonly label: string;
  readonly bindingPrefixes: readonly string[];
  read(node: BaseNode): unknown;
  prepare(
    target: BaseNode,
    reference: BaseNode,
  ): {
    intents: readonly EditIntent[];
    preview: LocalSceneComponentPatch;
  } | null;
}

/** Ignore collection identities when comparing appearance, never when writing it. */
export const styleValueKey = (value: unknown): string =>
  JSON.stringify(value ?? null, (key, entry: unknown) =>
    key === 'referenceId' ? undefined : entry,
  );

function componentRecipe<K extends keyof NodeComponents>(
  key: `style:${string}`,
  label: string,
  component: K,
  read: (node: BaseNode) => Partial<NonNullable<NodeComponents[K]>> | null,
  bindingPrefixes: readonly string[] = [],
): StyleRecipe {
  return {
    key,
    label,
    bindingPrefixes,
    read,
    prepare(target, reference) {
      const patch = read(reference);
      if (!patch || !read(target)) return null;
      const prepared = componentPatchEditIntents(
        { kind: 'node', nodeId: target.id },
        component,
        patch,
      );
      return prepared.ok
        ? {
            intents: prepared.intents,
            preview: { [component]: structuredClone(patch) },
          }
        : null;
    },
  };
}

const collectionRecipes: StyleRecipe[] = (
  ['effects', 'fills', 'strokes'] as const
).map((collection) => ({
  key: `style:${collection}`,
  label: collection,
  bindingPrefixes: [`${collection.slice(0, -1)}:`],
  read: (node) =>
    collection === 'effects'
      ? (node.components.effects?.effects ?? [])
      : collection === 'fills'
        ? (node.components.fills?.fills ?? [])
        : (node.components.strokes?.strokes ?? []),
  prepare(target, reference) {
    const identity = (index: number) =>
      `${target.id}:autocomplete:${collection}:${index}`;
    const sceneTarget = { kind: 'node', nodeId: target.id } as const;
    switch (collection) {
      case 'effects': {
        const items = structuredClone(
          reference.components.effects?.effects ?? [],
        ).map((item, index) => ({ ...item, referenceId: identity(index) }));
        return {
          intents: [
            {
              kind: 'replace-collection',
              target: sceneTarget,
              collection,
              items,
            },
          ],
          preview: { effects: { effects: items } },
        };
      }
      case 'fills': {
        const items = structuredClone(
          reference.components.fills?.fills ?? [],
        ).map((item, index) => ({ ...item, referenceId: identity(index) }));
        return {
          intents: [
            {
              kind: 'replace-collection',
              target: sceneTarget,
              collection,
              items,
            },
          ],
          preview: { fills: { fills: items } },
        };
      }
      case 'strokes': {
        const items = structuredClone(
          reference.components.strokes?.strokes ?? [],
        ).map((item, index) => ({ ...item, referenceId: identity(index) }));
        return {
          intents: [
            {
              kind: 'replace-collection',
              target: sceneTarget,
              collection,
              items,
            },
          ],
          preview: { strokes: { strokes: items } },
        };
      }
    }
  },
}));

function typography(node: BaseNode) {
  if (!node.components.text) return null;
  const samples = scanTextStyles({
    getAllNodes: () => new Map([[node.id, node]]),
  });
  const styles = samples.map((sample) => ({
    family: sample.family,
    size: sample.size,
    weight: sample.weight,
    lineHeight: sample.lineHeight ?? { unit: 'auto' as const },
    letterSpacing: sample.letterSpacing ?? { unit: 'px' as const, value: 0 },
  }));
  return styles.length &&
    styles.every((style) => styleValueKey(style) === styleValueKey(styles[0]))
    ? styles[0]!
    : null;
}

export const STYLE_RECIPES: readonly StyleRecipe[] = [
  ...collectionRecipes,
  componentRecipe('style:blendMode', 'blend mode', 'appearance', (n) => ({
    blendMode: n.components.appearance.blendMode,
  })),
  componentRecipe('style:clipContent', 'content clipping', 'children', (n) =>
    n.components.children
      ? { clipContent: n.components.children.clipContent ?? false }
      : null,
  ),
  componentRecipe(
    'style:imageAdjustments',
    'image adjustments',
    'image',
    (n) =>
      n.components.image
        ? {
            adjustments:
              n.components.image.adjustments ?? NEUTRAL_IMAGE_ADJUSTMENTS,
          }
        : null,
    ['image:'],
  ),
  componentRecipe(
    'style:imageFit',
    'image fit',
    'image',
    (n) => (n.components.image ? { fit: n.components.image.fit } : null),
    ['image:'],
  ),
  componentRecipe(
    'style:textAlignment',
    'text vertical alignment',
    'text',
    (n) =>
      n.components.text
        ? { verticalAlign: n.components.text.verticalAlign }
        : null,
    ['text:'],
  ),
  componentRecipe(
    'style:arrowheads',
    'arrowheads',
    'arrowheads',
    (n) => n.components.arrowheads ?? null,
  ),
  {
    key: 'style:typography',
    label: 'typography',
    bindingPrefixes: ['text:'],
    read: typography,
    prepare(target, reference) {
      const style = typography(reference);
      if (!style || !typography(target) || !target.components.text) return null;
      const sceneTarget = { kind: 'node', nodeId: target.id } as const;
      const intents = [
        createSetPropertyIntent(
          sceneTarget,
          { kind: 'text-field', field: 'fontFamily' },
          style.family,
        ),
        createSetPropertyIntent(
          sceneTarget,
          { kind: 'text-field', field: 'fontSize' },
          style.size,
        ),
        createSetPropertyIntent(
          sceneTarget,
          { kind: 'text-field', field: 'fontWeight' },
          style.weight,
        ),
        createSetPropertyIntent(
          sceneTarget,
          { kind: 'text-field', field: 'lineHeight' },
          style.lineHeight,
        ),
        createSetPropertyIntent(
          sceneTarget,
          { kind: 'text-field', field: 'letterSpacing' },
          style.letterSpacing,
        ),
      ];
      const doc = cloneTextDocFragment(target.components.text.doc);
      applyMarkToYFragment(doc, 'fontFamily', style.family);
      applyMarkToYFragment(doc, 'fontSize', style.size);
      applyMarkToYFragment(doc, 'fontWeight', style.weight);
      applyMarkToYFragment(doc, 'lineHeight', style.lineHeight);
      applyMarkToYFragment(doc, 'letterSpacing', style.letterSpacing);
      return { intents, preview: { text: { doc } } };
    },
  },
];

export function styleSnapshot(
  node: BaseNode,
): Readonly<Record<string, unknown>> {
  return Object.fromEntries(
    STYLE_RECIPES.flatMap((recipe) => {
      const value = recipe.read(node);
      if (
        value == null ||
        (Array.isArray(value) && !value.length) ||
        (recipe.key === 'style:blendMode' &&
          node.components.appearance.blendMode === 'normal')
      )
        return [];
      const serialized = styleValueKey(value);
      return [
        [
          recipe.key,
          serialized.length <= 2000
            ? JSON.parse(serialized)
            : { omitted: true },
        ],
      ];
    }),
  );
}
