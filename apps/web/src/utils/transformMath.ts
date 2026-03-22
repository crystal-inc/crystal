import type { SceneNode } from '@/types/nodes';
import type { Bounds, Point } from '@/types/geometry';
import { getWorldTransform } from './worldTransform';

/**
 * Computes axis-aligned bounding box for a set of nodes in world-space.
 * Accounts for node rotation by computing rotated corner positions.
 */
export function computeCombinedBounds(
  nodes: Map<string, SceneNode>,
  ids: Set<string>,
): Bounds {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const id of ids) {
    const node = nodes.get(id);
    if (!node) continue;
    const world = getWorldTransform(nodes, id);
    const corners = getRotatedCornersWorld(
      world.x, world.y, node.width, node.height, world.rotation,
    );
    for (const c of corners) {
      minX = Math.min(minX, c.x);
      minY = Math.min(minY, c.y);
      maxX = Math.max(maxX, c.x);
      maxY = Math.max(maxY, c.y);
    }
  }

  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/** Returns 4 corners of a rotated rectangle in world-space. Origin is top-left (wx, wy). */
export function getRotatedCornersWorld(
  wx: number, wy: number, w: number, h: number, rotationDeg: number,
): Point[] {
  const rad = (rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const cx = wx + w / 2;
  const cy = wy + h / 2;
  const hw = w / 2;
  const hh = h / 2;
  return [
    { x: cx + (-hw) * cos - (-hh) * sin, y: cy + (-hw) * sin + (-hh) * cos },
    { x: cx + hw * cos - (-hh) * sin,    y: cy + hw * sin + (-hh) * cos },
    { x: cx + hw * cos - hh * sin,       y: cy + hw * sin + hh * cos },
    { x: cx + (-hw) * cos - hh * sin,    y: cy + (-hw) * sin + hh * cos },
  ];
}

export type HandlePosition = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

export interface TransformSnapshot {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
}

export interface ResizeModifiers {
  shift: boolean;
  alt: boolean;
}

export function computeResize(
  startNodes: Map<string, TransformSnapshot>,
  startBounds: Bounds,
  handle: HandlePosition,
  cursorDelta: Point,
  modifiers: ResizeModifiers,
): Map<string, Partial<TransformSnapshot>> {
  let { x, y, width, height } = startBounds;

  const moveLeft = handle === 'nw' || handle === 'w' || handle === 'sw';
  const moveRight = handle === 'ne' || handle === 'e' || handle === 'se';
  const moveTop = handle === 'nw' || handle === 'n' || handle === 'ne';
  const moveBottom = handle === 'sw' || handle === 's' || handle === 'se';

  if (moveRight) width += cursorDelta.x;
  if (moveLeft) { x += cursorDelta.x; width -= cursorDelta.x; }
  if (moveBottom) height += cursorDelta.y;
  if (moveTop) { y += cursorDelta.y; height -= cursorDelta.y; }

  if (modifiers.alt) {
    if (moveRight) { x -= cursorDelta.x; width += cursorDelta.x; }
    if (moveLeft) { width -= cursorDelta.x; }
    if (moveBottom) { y -= cursorDelta.y; height += cursorDelta.y; }
    if (moveTop) { height -= cursorDelta.y; }
  }

  if (modifiers.shift && startBounds.width > 0 && startBounds.height > 0) {
    const aspectRatio = startBounds.width / startBounds.height;
    const isHorizontalHandle = handle === 'e' || handle === 'w';
    const isVerticalHandle = handle === 'n' || handle === 's';

    if (isHorizontalHandle) {
      const newHeight = width / aspectRatio;
      const dy = newHeight - height;
      y -= dy / 2;
      height = newHeight;
    } else if (isVerticalHandle) {
      const newWidth = height * aspectRatio;
      const dx = newWidth - width;
      x -= dx / 2;
      width = newWidth;
    } else {
      const candidateH = width / aspectRatio;
      const candidateW = height * aspectRatio;
      if (Math.abs(cursorDelta.x) > Math.abs(cursorDelta.y)) {
        const oldHeight = height;
        height = candidateH;
        if (moveTop) y += oldHeight - height;
      } else {
        const oldWidth = width;
        width = candidateW;
        if (moveLeft) x += oldWidth - width;
      }
    }
  }

  if (width < 1) { if (moveLeft) x += width - 1; width = 1; }
  if (height < 1) { if (moveTop) y += height - 1; height = 1; }

  const result = new Map<string, Partial<TransformSnapshot>>();
  const sx = startBounds.width > 0 ? width / startBounds.width : 1;
  const sy = startBounds.height > 0 ? height / startBounds.height : 1;

  for (const [id, snap] of startNodes) {
    result.set(id, {
      x: x + (snap.x - startBounds.x) * sx,
      y: y + (snap.y - startBounds.y) * sy,
      width: Math.max(1, snap.width * sx),
      height: Math.max(1, snap.height * sy),
    });
  }

  return result;
}

export function computeScale(
  startNodes: Map<string, TransformSnapshot>,
  startCenter: Point,
  handle: HandlePosition,
  cursorDelta: Point,
  startBounds: Bounds,
  startDescendants: Map<string, TransformSnapshot>,
): Map<string, Partial<TransformSnapshot>> {
  const isHorizontal = handle === 'e' || handle === 'w';
  const isVertical = handle === 'n' || handle === 's';

  let scaleFactor: number;
  if (isHorizontal) {
    scaleFactor = startBounds.width > 0
      ? (startBounds.width + (handle === 'w' ? -cursorDelta.x : cursorDelta.x)) / startBounds.width
      : 1;
  } else if (isVertical) {
    scaleFactor = startBounds.height > 0
      ? (startBounds.height + (handle === 'n' ? -cursorDelta.y : cursorDelta.y)) / startBounds.height
      : 1;
  } else {
    const dx = handle.includes('w') ? -cursorDelta.x : cursorDelta.x;
    const dy = handle.includes('n') ? -cursorDelta.y : cursorDelta.y;
    const diag = startBounds.width + startBounds.height;
    scaleFactor = diag > 0 ? (diag + dx + dy) / diag : 1;
  }

  scaleFactor = Math.max(0.01, scaleFactor);

  const result = new Map<string, Partial<TransformSnapshot>>();

  for (const [id, snap] of startNodes) {
    result.set(id, {
      x: startCenter.x + (snap.x - startCenter.x) * scaleFactor,
      y: startCenter.y + (snap.y - startCenter.y) * scaleFactor,
      width: Math.max(1, snap.width * scaleFactor),
      height: Math.max(1, snap.height * scaleFactor),
    });
  }

  for (const [id, snap] of startDescendants) {
    if (startNodes.has(id)) continue;
    result.set(id, {
      x: snap.x * scaleFactor,
      y: snap.y * scaleFactor,
      width: Math.max(1, snap.width * scaleFactor),
      height: Math.max(1, snap.height * scaleFactor),
    });
  }

  return result;
}

export function collectDescendantSnapshots(
  selectedIds: Set<string>,
  allNodes: Map<string, SceneNode>,
): Map<string, TransformSnapshot> {
  const result = new Map<string, TransformSnapshot>();

  const walk = (id: string) => {
    const node = allNodes.get(id);
    if (!node) return;
    for (const childId of node.childrenIds) {
      const child = allNodes.get(childId);
      if (!child) continue;
      result.set(childId, {
        x: child.x, y: child.y,
        width: child.width, height: child.height,
        rotation: child.rotation,
      });
      walk(childId);
    }
  };

  for (const id of selectedIds) {
    const node = allNodes.get(id);
    if (node?.type === 'frame') walk(id);
  }

  return result;
}

export function computeRotate(
  startNodes: Map<string, TransformSnapshot>,
  center: Point,
  startAngle: number,
  currentCursor: Point,
  shift: boolean,
): Map<string, Partial<TransformSnapshot>> {
  const currentAngle = Math.atan2(
    currentCursor.y - center.y,
    currentCursor.x - center.x,
  );

  let deltaAngle = currentAngle - startAngle;

  if (shift) {
    const snap = (Math.PI / 180) * 15;
    deltaAngle = Math.round(deltaAngle / snap) * snap;
  }

  const result = new Map<string, Partial<TransformSnapshot>>();
  const cos = Math.cos(deltaAngle);
  const sin = Math.sin(deltaAngle);

  for (const [id, snap] of startNodes) {
    const dx = snap.x - center.x;
    const dy = snap.y - center.y;
    const newX = center.x + dx * cos - dy * sin;
    const newY = center.y + dx * sin + dy * cos;

    const deltaAngleDeg = (deltaAngle * 180) / Math.PI;
    const newRotation = snap.rotation + deltaAngleDeg;

    result.set(id, {
      x: newX,
      y: newY,
      rotation: newRotation,
    });
  }

  return result;
}
