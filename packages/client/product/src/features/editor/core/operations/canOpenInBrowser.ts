import type { BaseNode } from '@repo/engine/nodes';
import { getClientHost } from '@/platform/clientHostRegistry';

export interface CanOpenInBrowserInput {
  /** The concrete nodes the selection resolves to. */
  readonly nodes: readonly BaseNode[];
  /** How many targets the selection holds; an instance layer is a target with no node of its own. */
  readonly targetCount: number;
}

/**
 * Whether a selection can be opened as a preview in the embedded browser: the
 * host has one, and the selection is only concrete, non-slice nodes.
 */
export function canOpenInBrowser({
  nodes,
  targetCount,
}: CanOpenInBrowserInput): boolean {
  return (
    !!getClientHost().browser &&
    nodes.length > 0 &&
    nodes.length === targetCount &&
    !nodes.some((node) => node.type === 'slice')
  );
}
