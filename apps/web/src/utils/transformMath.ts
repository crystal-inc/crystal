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

export interface ScaleModifiers {
  alt: boolean;
}

/** Anchor offset from center in local (unrotated) space for the OPPOSITE side of a handle. */
function getAnchorLocalOffset(handle: HandlePosition, w: number, h: number): Point {
  const hw = w / 2;
  const hh = h / 2;
  switch (handle) {
    case 'se': return { x: -hw, y: -hh };
    case 'sw': return { x: hw, y: -hh };
    case 'ne': return { x: -hw, y: hh };
    case 'nw': return { x: hw, y: hh };
    case 'e':  return { x: -hw, y: 0 };
    case 'w':  return { x: hw, y: 0 };
    case 's':  return { x: 0, y: -hh };
    case 'n':  return { x: 0, y: hh };
  }
}

/** Anchor point in world space on the AABB (opposite corner/edge of the handle). */
function getAnchorWorldPointAABB(handle: HandlePosition, bounds: Bounds): Point {
  const { x, y, width, height } = bounds;
  switch (handle) {
    case 'se': return { x, y };
    case 'sw': return { x: x + width, y };
    case 'ne': return { x, y: y + height };
    case 'nw': return { x: x + width, y: y + height };
    case 'e':  return { x, y: y + height / 2 };
    case 'w':  return { x: x + width, y: y + height / 2 };
    case 's':  return { x: x + width / 2, y };
    case 'n':  return { x: x + width / 2, y: y + height };
  }
}

/**
 * Rotation-aware resize for a single selected object.
 * Projects cursor delta onto the object's local axes and anchors the opposite corner.
 */
export function computeResizeSingle(
  snap: TransformSnapshot,
  handle: HandlePosition,
  cursorDelta: Point,
  modifiers: ResizeModifiers,
): Partial<TransformSnapshot> {
  const rad = (snap.rotation * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  // Project cursor delta onto object's local axes
  const localDx = cursorDelta.x * cos + cursorDelta.y * sin;
  const localDy = -cursorDelta.x * sin + cursorDelta.y * cos;

  const moveLeft = handle === 'nw' || handle === 'w' || handle === 'sw';
  const moveRight = handle === 'ne' || handle === 'e' || handle === 'se';
  const moveTop = handle === 'nw' || handle === 'n' || handle === 'ne';
  const moveBottom = handle === 'sw' || handle === 's' || handle === 'se';

  let dw = 0;
  let dh = 0;
  if (moveRight) dw += localDx;
  if (moveLeft) dw -= localDx;
  if (moveBottom) dh += localDy;
  if (moveTop) dh -= localDy;

  if (modifiers.alt) { dw *= 2; dh *= 2; }

  let newW = snap.width + dw;
  let newH = snap.height + dh;

  // Shift: aspect ratio lock
  if (modifiers.shift && snap.width > 0 && snap.height > 0) {
    const ar = snap.width / snap.height;
    const isHorz = handle === 'e' || handle === 'w';
    const isVert = handle === 'n' || handle === 's';
    if (isHorz) {
      newH = newW / ar;
    } else if (isVert) {
      newW = newH * ar;
    } else {
      newH = newW / ar;
    }
  }

  // Clamp minimum size
  newW = Math.max(1, newW);
  newH = Math.max(1, newH);

  const cx = snap.x + snap.width / 2;
  const cy = snap.y + snap.height / 2;

  if (modifiers.alt) {
    // Alt: expand from center — center stays fixed
    return { x: cx - newW / 2, y: cy - newH / 2, width: newW, height: newH };
  }

  // Anchor the opposite corner in world space
  const anchorLocal = getAnchorLocalOffset(handle, snap.width, snap.height);
  const anchorWx = cx + anchorLocal.x * cos - anchorLocal.y * sin;
  const anchorWy = cy + anchorLocal.x * sin + anchorLocal.y * cos;

  const newAnchorLocal = getAnchorLocalOffset(handle, newW, newH);
  const newCx = anchorWx - (newAnchorLocal.x * cos - newAnchorLocal.y * sin);
  const newCy = anchorWy - (newAnchorLocal.x * sin + newAnchorLocal.y * cos);

  return { x: newCx - newW / 2, y: newCy - newH / 2, width: newW, height: newH };
}

/**
 * Rotation-aware uniform scale for a single selected object.
 * Anchors opposite corner (Alt: center). Also scales descendants.
 */
export function computeScaleSingle(
  nodeId: string,
  snap: TransformSnapshot,
  handle: HandlePosition,
  cursorDelta: Point,
  modifiers: ScaleModifiers,
  startDescendants: Map<string, TransformSnapshot>,
): Map<string, Partial<TransformSnapshot>> {
  const rad = (snap.rotation * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  // Project delta onto local axes
  const localDx = cursorDelta.x * cos + cursorDelta.y * sin;
  const localDy = -cursorDelta.x * sin + cursorDelta.y * cos;

  const isHorz = handle === 'e' || handle === 'w';
  const isVert = handle === 'n' || handle === 's';

  let scaleFactor: number;
  if (isHorz) {
    const dx = handle === 'w' ? -localDx : localDx;
    scaleFactor = snap.width > 0 ? (snap.width + dx) / snap.width : 1;
  } else if (isVert) {
    const dy = handle === 'n' ? -localDy : localDy;
    scaleFactor = snap.height > 0 ? (snap.height + dy) / snap.height : 1;
  } else {
    const dx = handle.includes('w') ? -localDx : localDx;
    const dy = handle.includes('n') ? -localDy : localDy;
    const diag = snap.width + snap.height;
    scaleFactor = diag > 0 ? (diag + dx + dy) / diag : 1;
  }

  scaleFactor = Math.max(0.01, scaleFactor);

  const newW = Math.max(1, snap.width * scaleFactor);
  const newH = Math.max(1, snap.height * scaleFactor);

  const cx = snap.x + snap.width / 2;
  const cy = snap.y + snap.height / 2;

  const result = new Map<string, Partial<TransformSnapshot>>();

  if (modifiers.alt) {
    // Alt: scale from center
    result.set(nodeId, { x: cx - newW / 2, y: cy - newH / 2, width: newW, height: newH });
  } else {
    // Anchor opposite corner
    const anchorLocal = getAnchorLocalOffset(handle, snap.width, snap.height);
    const anchorWx = cx + anchorLocal.x * cos - anchorLocal.y * sin;
    const anchorWy = cy + anchorLocal.x * sin + anchorLocal.y * cos;

    const newAnchorLocal = getAnchorLocalOffset(handle, newW, newH);
    const newCx = anchorWx - (newAnchorLocal.x * cos - newAnchorLocal.y * sin);
    const newCy = anchorWy - (newAnchorLocal.x * sin + newAnchorLocal.y * cos);

    result.set(nodeId, { x: newCx - newW / 2, y: newCy - newH / 2, width: newW, height: newH });
  }

  // Scale descendants (local positions relative to parent)
  for (const [id, desc] of startDescendants) {
    result.set(id, {
      x: desc.x * scaleFactor,
      y: desc.y * scaleFactor,
      width: Math.max(1, desc.width * scaleFactor),
      height: Math.max(1, desc.height * scaleFactor),
    });
  }

  return result;
}

/** AABB-based resize for multi-selection (no single rotation angle). */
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
      const oldHeight = height;
      height = width / aspectRatio;
      if (moveTop) y += oldHeight - height;
    }
  }

  // Flip when dragged past opposite edge (like Figma)
  if (width < 0) { x += width; width = -width; }
  if (height < 0) { y += height; height = -height; }

  const result = new Map<string, Partial<TransformSnapshot>>();
  const sx = startBounds.width > 0 ? width / startBounds.width : 1;
  const sy = startBounds.height > 0 ? height / startBounds.height : 1;

  for (const [id, snap] of startNodes) {
    result.set(id, {
      x: x + (snap.x - startBounds.x) * sx,
      y: y + (snap.y - startBounds.y) * sy,
      width: Math.max(1, snap.width * Math.abs(sx)),
      height: Math.max(1, snap.height * Math.abs(sy)),
    });
  }

  return result;
}

/** AABB-based scale for multi-selection. Anchors opposite corner (Alt: center). */
export function computeScale(
  startNodes: Map<string, TransformSnapshot>,
  startCenter: Point,
  handle: HandlePosition,
  cursorDelta: Point,
  startBounds: Bounds,
  startDescendants: Map<string, TransformSnapshot>,
  modifiers: ScaleModifiers,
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

  // Pivot: opposite corner by default, center with Alt
  const pivot = modifiers.alt
    ? startCenter
    : getAnchorWorldPointAABB(handle, startBounds);

  const result = new Map<string, Partial<TransformSnapshot>>();

  for (const [id, snap] of startNodes) {
    result.set(id, {
      x: pivot.x + (snap.x - pivot.x) * scaleFactor,
      y: pivot.y + (snap.y - pivot.y) * scaleFactor,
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
    // Rotate node's CENTER around the selection center, then derive new top-left
    const nodeCenterX = snap.x + snap.width / 2;
    const nodeCenterY = snap.y + snap.height / 2;
    const dx = nodeCenterX - center.x;
    const dy = nodeCenterY - center.y;
    const newCenterX = center.x + dx * cos - dy * sin;
    const newCenterY = center.y + dx * sin + dy * cos;

    const deltaAngleDeg = (deltaAngle * 180) / Math.PI;
    const newRotation = snap.rotation + deltaAngleDeg;

    result.set(id, {
      x: newCenterX - snap.width / 2,
      y: newCenterY - snap.height / 2,
      rotation: newRotation,
    });
  }

  return result;
}
