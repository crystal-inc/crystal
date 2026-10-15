import {
  mapAffinePoint,
  type Point,
  type WorldTransformCache,
} from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { RemoteCollaborator } from '../../core/PresenceProvider';
import {
  resolveEffectiveWorldAffine,
  type EffectiveTransformFrame,
} from '../../core/effectiveTransform';
import { resolveLayoutSnapshotFromSource } from '../readback/activeTextLayoutSource';
import { mapPMPosToLayout } from '../../shapes/text/caretPosition';
import { buildSelectionRects } from '../../shapes/text/selectionRects';
import type { FlatRemoteSelection } from './encodeChrome';

/** Degenerate rotated boxes draw exact affine segments through the existing colored outline wire. */
export function remoteOutlineSegment(
  from: Point,
  to: Point,
  color: number,
): FlatRemoteSelection {
  const width = Math.hypot(to.x - from.x, to.y - from.y);
  return {
    x: (from.x + to.x - width) / 2,
    y: (from.y + to.y) / 2,
    w: width,
    h: 0,
    rotation: Math.atan2(to.y - from.y, to.x - from.x),
    color,
  };
}

export function remoteOutlineEdges(
  corners: readonly Point[],
  color: number,
): FlatRemoteSelection[] {
  return corners.map((point, index) =>
    remoteOutlineSegment(point, corners[(index + 1) % corners.length]!, color),
  );
}

/** Canonical glyph positions; unavailable/stale readbacks defer instead of fabricating layout. */
export function collectRemoteTextChrome(
  graph: SceneGraphLike,
  cache: WorldTransformCache,
  peer: RemoteCollaborator,
  frame: EffectiveTransformFrame,
): { outlines: FlatRemoteSelection[]; pendingNodeId?: string } {
  const selection = peer.textSelection;
  const node = selection && graph.getNode(selection.nodeId);
  if (!selection || node?.type !== 'text') return { outlines: [] };
  const layout = resolveLayoutSnapshotFromSource(node.id);
  if (!layout) return { outlines: [], pendingNodeId: node.id };
  if (layout.writingMode !== 'horizontal-tb') return { outlines: [] };
  const affine = resolveEffectiveWorldAffine(graph, cache, node.id, frame);
  const map = (x: number, y: number) => mapAffinePoint(affine, { x, y });
  const width = node.components.transform.width;
  if (selection.from === selection.to) {
    const caret =
      layout.lines.length === 0
        ? { inlineStart: 0, blockStart: 0, blockSize: layout.blockSize }
        : mapPMPosToLayout({
            pmPos: selection.from,
            layout,
            containerInlineSize: width,
            storedMarks: null,
          });
    return {
      outlines: [
        remoteOutlineSegment(
          map(caret.inlineStart, caret.blockStart),
          map(caret.inlineStart, caret.blockStart + caret.blockSize),
          peer.color,
        ),
      ],
    };
  }
  const rects = buildSelectionRects({
    from: selection.from,
    to: selection.to,
    layout,
    containerInlineSize: width,
  });
  return {
    outlines: rects.flatMap((rect) =>
      remoteOutlineEdges(
        [
          map(rect.inlineStart, rect.blockStart),
          map(rect.inlineStart + rect.inlineSize, rect.blockStart),
          map(
            rect.inlineStart + rect.inlineSize,
            rect.blockStart + rect.blockSize,
          ),
          map(rect.inlineStart, rect.blockStart + rect.blockSize),
        ],
        peer.color,
      ),
    ),
  };
}
