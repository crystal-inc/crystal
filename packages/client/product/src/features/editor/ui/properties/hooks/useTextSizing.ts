import { hasComponent, type BaseNode } from '@repo/engine/nodes';
import {
  createSetPropertyIntent,
  type EditIntent,
  type LayoutEditIntent,
} from '@repo/engine/operations';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  type FlexItemSizing,
} from '@repo/engine/layout';
import type { ResolvedSceneTarget } from '@repo/engine/scene';
import { editLabelFor } from '@/features/editor/core/constants';
import {
  textAutoResizeWithHug,
  textHugsAxis,
} from '@/features/editor/core/operations/text';
import type { WithMixed } from '@/features/editor/core/utils/mixed';
import { PROPERTY_TARGET } from '../propertyTargets';
import { useEditSelection } from './useEditSelection';
import { useNodeReader } from './useNodeReader';

type Axis = 'horizontal' | 'vertical';

/** A child's sizing intents, from `useLayoutChild`; undefined outside a layout. */
type SizingIntentsFor = (
  target: ResolvedSceneTarget,
  axis: Axis,
  value: FlexItemSizing,
) => readonly LayoutEditIntent[] | undefined;

function textAutoResizeOf(node: BaseNode) {
  return hasComponent(node, 'text') ? node.components.text.autoResize : null;
}

/**
 * W/H sizing for a selection of text: Hug is the text's own auto-resize on
 * that axis (see `textAutoResizeWithHug`), Fill stays a layout-child sizing.
 * One choice writes both halves in one undo step, so picking Fill on an
 * auto-width text also stops it hugging its width, as in Figma.
 */
export function useTextSizing(
  targets: readonly ResolvedSceneTarget[],
  sizingIntentsFor: SizingIntentsFor,
  insideAutoLayout: boolean,
) {
  const edit = useEditSelection(targets);
  const nodes = targets.map(({ node }) => node);
  const read = useNodeReader(nodes);
  const isText =
    nodes.length > 0 && nodes.every((node) => hasComponent(node, 'text'));
  const hugs = (axis: Axis): WithMixed<boolean> | undefined =>
    isText
      ? read((node) => textHugsAxis(textAutoResizeOf(node)!, axis))
      : undefined;

  const setSizing = (axis: Axis, choice: 'fixed' | 'hug' | 'fill') =>
    edit(
      editLabelFor(axis === 'horizontal' ? 'widthSizing' : 'heightSizing'),
      (resolved) => {
        const current = textAutoResizeOf(resolved.node);
        if (current === null) return undefined;
        const intents: EditIntent[] = [];
        if (insideAutoLayout) {
          const item = (
            resolved.node.components.layoutChild ?? DEFAULT_FLEX_ITEM_LAYOUT
          ).sizing[axis];
          if (item !== choice) {
            const childIntents = sizingIntentsFor(resolved, axis, choice);
            if (childIntents) intents.push(...childIntents);
          }
        }
        const next = textAutoResizeWithHug(current, axis, choice === 'hug');
        if (next !== current)
          intents.push(
            createSetPropertyIntent(
              resolved.target,
              PROPERTY_TARGET.text.autoResize,
              next,
            ),
          );
        return intents;
      },
    );

  return {
    isText,
    widthHugs: hugs('horizontal'),
    heightHugs: hugs('vertical'),
    setSizing,
  };
}
