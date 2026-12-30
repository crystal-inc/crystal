import type { LayerWindow } from './layerWindow';
import {
  nodeSceneTarget,
  sceneTargetKey,
  type SceneTarget,
} from '@repo/engine/scene';
import type { LayerTreeItem } from './layerTreeProjection';

/**
 * The rows a Shift-click selects in the Layers panel: every visible row from
 * the anchor (the row last clicked without Shift) to the clicked row, both
 * included, in the panel's top-to-bottom order. Rows inside collapsed
 * containers are not in `rows`, so they are not selected.
 *
 * `null` when the anchor is not a visible row: the caller then selects the
 * clicked row as if there were no anchor.
 */
export function layerRowRange(
  rows: readonly LayerTreeItem[] | LayerWindow,
  anchorNodeId: string,
  target: SceneTarget,
): SceneTarget[] | null {
  const indexOf = (item: SceneTarget) => {
    if ('indexOfTarget' in rows) return rows.indexOfTarget(item);
    const key = sceneTargetKey(item);
    return rows.findIndex((row) => row.key === key);
  };
  const anchor = indexOf(nodeSceneTarget(anchorNodeId));
  if (anchor < 0) return null;
  const end = indexOf(target);
  if (end < 0) return null;
  const [from, to] = anchor <= end ? [anchor, end] : [end, anchor];
  return rows.slice(from, to + 1).map((row) => row.target);
}
