import type { BaseNode } from '../nodes/types';
import type { FlexDistribution, FlexLayout } from './flex/types';

/** Automatic distribution modes consume non-negative remaining free space. */
export function isAutomaticDistribution(
  distribution: FlexDistribution,
): boolean {
  return distribution !== 'packed';
}

/** The sole public current Auto Layout container configuration. */
export function getNodeAutoLayout(node: BaseNode): FlexLayout | null {
  return node.components.children?.flexLayout ?? null;
}

export function hasAutoLayout(node: BaseNode): boolean {
  return getNodeAutoLayout(node) != null;
}
