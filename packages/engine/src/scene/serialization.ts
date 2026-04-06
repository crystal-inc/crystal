import type { SceneSnapshot } from './SceneGraph';
import type { BaseNode } from '../nodes/types';
import type { ColorStyle } from '@repo/paint';

export interface SerializedSceneSnapshot {
  formatVersion: 1;
  nodes: Record<string, BaseNode>;
  rootIds: string[];
  colorStyles?: Record<string, ColorStyle>;
}

export function serializeSnapshot(snapshot: SceneSnapshot): SerializedSceneSnapshot {
  const nodes: Record<string, BaseNode> = {};
  for (const [id, node] of snapshot.nodes) {
    nodes[id] = node;
  }

  const colorStyles: Record<string, ColorStyle> | undefined =
    snapshot.colorStyles && snapshot.colorStyles.size > 0
      ? Object.fromEntries(snapshot.colorStyles)
      : undefined;

  return {
    formatVersion: 1,
    nodes,
    rootIds: [...snapshot.rootIds],
    colorStyles,
  };
}

export function deserializeSnapshot(data: SerializedSceneSnapshot): SceneSnapshot {
  const nodes = new Map<string, BaseNode>(Object.entries(data.nodes));
  const colorStyles = data.colorStyles
    ? new Map<string, ColorStyle>(Object.entries(data.colorStyles))
    : new Map<string, ColorStyle>();

  return {
    nodes,
    rootIds: [...data.rootIds],
    colorStyles,
  };
}
