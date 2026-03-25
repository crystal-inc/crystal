import type {
  Bounds,
  Point,
  HandlePosition,
  ResizeModifiers,
  ScaleModifiers,
  TransformSnapshot,
} from './types';
import { getWorldTransform } from './worldTransform';
import type { SceneGraph } from '../scene/SceneGraph';
import { hasComponent } from '../nodes/guards';

export function computeCombinedBounds(
  graph: SceneGraph,
  ids: Set<string>,
): Bounds {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const id of ids) {
    const node = graph.getNode(id);
    if (!node) continue;
    const world = getWorldTransform(graph, id);
    const { width, height } = node.components.transform;
    const corners = getRotatedCornersWorld(
      world.x,
      world.y,
      width,
      height,
      world.rotation,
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

export function getRotatedCornersWorld(
  wx: number,
  wy: number,
  w: number,
  h: number,
  rotationDeg: number,
): Point[] {
  const rad = (rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const cx = wx + w / 2;
  const cy = wy + h / 2;
  const hw = w / 2;
  const hh = h / 2;
  return [
    { x: cx + -hw * cos - -hh * sin, y: cy + -hw * sin + -hh * cos },
    { x: cx + hw * cos - -hh * sin, y: cy + hw * sin + -hh * cos },
    { x: cx + hw * cos - hh * sin, y: cy + hw * sin + hh * cos },
    { x: cx + -hw * cos - hh * sin, y: cy + -hw * sin + hh * cos },
  ];
}

/** Anchor offset from center in local (unrotated) space for the OPPOSITE side of a handle. */
function getAnchorLocalOffset(
  handle: HandlePosition,
  w: number,
  h: number,
): Point {
  const hw = w / 2;
  const hh = h / 2;
  switch (handle) {
    case 'se':
      return { x: -hw, y: -hh };
    case 'sw':
      return { x: hw, y: -hh };
    case 'ne':
      return { x: -hw, y: hh };
    case 'nw':
      return { x: hw, y: hh };
    case 'e':
      return { x: -hw, y: 0 };
    case 'w':
      return { x: hw, y: 0 };
    case 's':
      return { x: 0, y: -hh };
    case 'n':
      return { x: 0, y: hh };
  }
}

/** Anchor point in world space on the AABB (opposite corner/edge of the handle). */
function getAnchorWorldPointAABB(
  handle: HandlePosition,
  bounds: Bounds,
): Point {
  const { x, y, width, height } = bounds;
  switch (handle) {
    case 'se':
      return { x, y };
    case 'sw':
      return { x: x + width, y };
    case 'ne':
      return { x, y: y + height };
    case 'nw':
      return { x: x + width, y: y + height };
    case 'e':
      return { x, y: y + height / 2 };
    case 'w':
      return { x: x + width, y: y + height / 2 };
    case 's':
      return { x: x + width / 2, y };
    case 'n':
      return { x: x + width / 2, y: y + height };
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

  if (modifiers.alt) {
    dw *= 2;
    dh *= 2;
  }

  let width = snap.width + dw;
  let height = snap.height + dh;

  // Shift: aspect ratio lock
  if (modifiers.shift && snap.width > 0 && snap.height > 0) {
    const ar = snap.width / snap.height;
    const isHorz = handle === 'e' || handle === 'w';
    const isVert = handle === 'n' || handle === 's';
    if (isHorz) {
      height = width / ar;
    } else if (isVert) {
      width = height * ar;
    } else {
      height = width / ar;
    }
  }

  // Flip when dragged past opposite edge (like Figma)
  let flipX = false;
  let flipY = false;
  if (width < 0) {
    width = -width;
    flipX = true;
  }
  if (height < 0) {
    height = -height;
    flipY = true;
  }
  width = Math.max(1, width);
  height = Math.max(1, height);

  const cx = snap.x + snap.width / 2;
  const cy = snap.y + snap.height / 2;

  if (modifiers.alt) {
    return {
      x: cx - width / 2,
      y: cy - height / 2,
      width,
      height,
    };
  }

  // Anchor the opposite corner in world space
  const anchor = getAnchorLocalOffset(handle, snap.width, snap.height);
  const anchorWx = cx + anchor.x * cos - anchor.y * sin;
  const anchorWy = cy + anchor.x * sin + anchor.y * cos;

  // Compute new anchor offset — flip if dimensions crossed zero
  const resizedAnchor = getAnchorLocalOffset(handle, width, height);
  if (flipX) resizedAnchor.x = -resizedAnchor.x;
  if (flipY) resizedAnchor.y = -resizedAnchor.y;

  const centerX = anchorWx - (resizedAnchor.x * cos - resizedAnchor.y * sin);
  const centerY = anchorWy - (resizedAnchor.x * sin + resizedAnchor.y * cos);

  return {
    x: centerX - width / 2,
    y: centerY - height / 2,
    width,
    height,
  };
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
    // Corner: Shift constrains to dominant axis, otherwise use diagonal
    const dx = handle.includes('w') ? -localDx : localDx;
    const dy = handle.includes('n') ? -localDy : localDy;
    if (modifiers.shift) {
      const sx = snap.width > 0 ? (snap.width + dx) / snap.width : 1;
      const sy = snap.height > 0 ? (snap.height + dy) / snap.height : 1;
      scaleFactor = Math.abs(dx) > Math.abs(dy) ? sx : sy;
    } else {
      const diag = snap.width + snap.height;
      scaleFactor = diag > 0 ? (diag + dx + dy) / diag : 1;
    }
  }

  // Allow flipping (negative scale)
  let flipped = false;
  if (scaleFactor < 0) {
    scaleFactor = -scaleFactor;
    flipped = true;
  }
  scaleFactor = Math.max(0.01, scaleFactor);

  const width = Math.max(1, snap.width * scaleFactor);
  const height = Math.max(1, snap.height * scaleFactor);

  const cx = snap.x + snap.width / 2;
  const cy = snap.y + snap.height / 2;

  const result = new Map<string, Partial<TransformSnapshot>>();

  if (modifiers.alt) {
    result.set(nodeId, {
      x: cx - width / 2,
      y: cy - height / 2,
      width,
      height,
    });
  } else {
    const anchor = getAnchorLocalOffset(handle, snap.width, snap.height);
    const anchorWx = cx + anchor.x * cos - anchor.y * sin;
    const anchorWy = cy + anchor.x * sin + anchor.y * cos;

    const scaledAnchor = getAnchorLocalOffset(handle, width, height);
    if (flipped) {
      scaledAnchor.x = -scaledAnchor.x;
      scaledAnchor.y = -scaledAnchor.y;
    }

    const centerX =
      anchorWx - (scaledAnchor.x * cos - scaledAnchor.y * sin);
    const centerY =
      anchorWy - (scaledAnchor.x * sin + scaledAnchor.y * cos);

    result.set(nodeId, {
      x: centerX - width / 2,
      y: centerY - height / 2,
      width,
      height,
    });
  }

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

/** AABB-based resize for multi-selection. */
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
  if (moveLeft) {
    x += cursorDelta.x;
    width -= cursorDelta.x;
  }
  if (moveBottom) height += cursorDelta.y;
  if (moveTop) {
    y += cursorDelta.y;
    height -= cursorDelta.y;
  }

  if (modifiers.alt) {
    if (moveRight) {
      x -= cursorDelta.x;
      width += cursorDelta.x;
    }
    if (moveLeft) {
      width -= cursorDelta.x;
    }
    if (moveBottom) {
      y -= cursorDelta.y;
      height += cursorDelta.y;
    }
    if (moveTop) {
      height -= cursorDelta.y;
    }
  }

  if (
    modifiers.shift &&
    startBounds.width > 0 &&
    startBounds.height > 0
  ) {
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

  if (width < 0) {
    x += width;
    width = -width;
  }
  if (height < 0) {
    y += height;
    height = -height;
  }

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
    scaleFactor =
      startBounds.width > 0
        ? (startBounds.width +
            (handle === 'w' ? -cursorDelta.x : cursorDelta.x)) /
          startBounds.width
        : 1;
  } else if (isVertical) {
    scaleFactor =
      startBounds.height > 0
        ? (startBounds.height +
            (handle === 'n' ? -cursorDelta.y : cursorDelta.y)) /
          startBounds.height
        : 1;
  } else {
    // Corner: Shift constrains to dominant axis
    const dx = handle.includes('w') ? -cursorDelta.x : cursorDelta.x;
    const dy = handle.includes('n') ? -cursorDelta.y : cursorDelta.y;
    if (modifiers.shift) {
      const sx = startBounds.width > 0 ? (startBounds.width + dx) / startBounds.width : 1;
      const sy = startBounds.height > 0 ? (startBounds.height + dy) / startBounds.height : 1;
      scaleFactor = Math.abs(dx) > Math.abs(dy) ? sx : sy;
    } else {
      const diag = startBounds.width + startBounds.height;
      scaleFactor = diag > 0 ? (diag + dx + dy) / diag : 1;
    }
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
  graph: SceneGraph,
  selectedIds: Set<string>,
): Map<string, TransformSnapshot> {
  const result = new Map<string, TransformSnapshot>();

  const walk = (id: string) => {
    const node = graph.getNode(id);
    if (!node || !hasComponent(node, 'children')) return;
    for (const childId of node.components.children.childrenIds) {
      const child = graph.getNode(childId);
      if (!child) continue;
      const t = child.components.transform;
      result.set(childId, {
        x: t.x,
        y: t.y,
        width: t.width,
        height: t.height,
        rotation: t.rotation,
      });
      walk(childId);
    }
  };

  for (const id of selectedIds) {
    const node = graph.getNode(id);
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
    const nodeCenterX = snap.x + snap.width / 2;
    const nodeCenterY = snap.y + snap.height / 2;
    const dx = nodeCenterX - center.x;
    const dy = nodeCenterY - center.y;
    const newCenterX = center.x + dx * cos - dy * sin;
    const newCenterY = center.y + dx * sin + dy * cos;
    const deltaAngleDeg = (deltaAngle * 180) / Math.PI;

    result.set(id, {
      x: newCenterX - snap.width / 2,
      y: newCenterY - snap.height / 2,
      rotation: snap.rotation + deltaAngleDeg,
    });
  }

  return result;
}
