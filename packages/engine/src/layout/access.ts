import { isCurrentFlexFlowChild } from './flex/createAuthoredFlexState';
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

/**
 * The auto layout container that positions `node`, or `null` when the node is
 * not in a flow: a root, a child of a plain frame, or an absolute / hidden /
 * non-participating child of an auto layout frame.
 */
export function flowContainerOf(
  node: BaseNode,
  parent: BaseNode | null | undefined,
): BaseNode | null {
  if (!parent || getNodeAutoLayout(parent) === null) return null;
  return isCurrentFlexFlowChild(node) ? parent : null;
}
