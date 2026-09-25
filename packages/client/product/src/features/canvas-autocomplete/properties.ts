import { uniformValue } from '@repo/shared';
import type { BaseNode } from '@repo/engine/nodes';
import {
  createSetPropertyIntent,
  type EditIntent,
} from '@repo/engine/operations';
import { parseSource } from '@repo/engine/tokens';

export const CONTINUATION_PROPERTIES = [
  'width',
  'height',
  'opacity',
  'cornerRadius',
  'cornerSmoothing',
  'x',
  'y',
] as const;
export type ContinuationProperty = (typeof CONTINUATION_PROPERTIES)[number];

export const PROPERTY_LABELS: Record<ContinuationProperty, string> = {
  width: 'width',
  height: 'height',
  opacity: 'opacity',
  cornerRadius: 'corner radius',
  cornerSmoothing: 'corner smoothing',
  x: 'horizontal position',
  y: 'vertical position',
};

export function readContinuationProperty(
  node: BaseNode,
  property: ContinuationProperty,
): number | null {
  let value: unknown;
  switch (property) {
    case 'width':
    case 'height':
    case 'x':
    case 'y':
      value = node.components.transform[property];
      break;
    case 'opacity':
      value = node.components.appearance.opacity;
      break;
    case 'cornerRadius': {
      const radius = node.components.cornerRadius?.cornerRadius;
      value = radius?.kind === 'uniform' ? radius.value : null;
      break;
    }
    case 'cornerSmoothing':
      value = node.components.cornerSmoothing?.cornerSmoothing;
      break;
  }
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function hasDrivenContinuationProperty(
  node: BaseNode,
  property: ContinuationProperty,
): boolean {
  const prefix = ['width', 'height', 'x', 'y'].includes(property)
    ? `transform:${property}`
    : property === 'opacity'
      ? 'appearance:opacity'
      : `${property}:`;
  return Object.entries(node.components.valueSources?.sources ?? {}).some(
    ([key, value]) =>
      key.startsWith(prefix) &&
      parseSource(value.source, 'number').kind !== 'literal',
  );
}

export function continuationIntent(
  nodeId: string,
  property: ContinuationProperty,
  value: number,
): EditIntent {
  const target = { kind: 'node', nodeId } as const;
  switch (property) {
    case 'x':
      return createSetPropertyIntent(
        target,
        { kind: 'component-field', component: 'transform', path: ['x'] },
        value,
      );
    case 'y':
      return createSetPropertyIntent(
        target,
        { kind: 'component-field', component: 'transform', path: ['y'] },
        value,
      );
    case 'width':
      return createSetPropertyIntent(
        target,
        { kind: 'component-field', component: 'transform', path: ['width'] },
        value,
      );
    case 'height':
      return createSetPropertyIntent(
        target,
        { kind: 'component-field', component: 'transform', path: ['height'] },
        value,
      );
    case 'opacity':
      return createSetPropertyIntent(
        target,
        { kind: 'component-field', component: 'appearance', path: ['opacity'] },
        value,
      );
    case 'cornerRadius':
      return createSetPropertyIntent(
        target,
        {
          kind: 'component-field',
          component: 'cornerRadius',
          path: ['cornerRadius'],
        },
        uniformValue(value),
      );
    case 'cornerSmoothing':
      return createSetPropertyIntent(
        target,
        {
          kind: 'component-field',
          component: 'cornerSmoothing',
          path: ['cornerSmoothing'],
        },
        value,
      );
  }
}
