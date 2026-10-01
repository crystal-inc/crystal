import type { PathVertex, SubPath, VertexType } from '../nodes/types';

const DEFAULT_HANDLE_LENGTH = 30;

export interface PathVertexRef {
  readonly subPathIndex: number;
  readonly vertexIndex: number;
}

/** Pure contour edits shared by canvas gestures and inspector fields. */
export type PathEdit =
  | {
      readonly kind: 'set-vertex';
      readonly at: PathVertexRef;
      readonly changes: Partial<Pick<PathVertex, 'x' | 'y' | 'vertexType'>>;
    }
  | { readonly kind: 'toggle-vertex-type'; readonly at: PathVertexRef }
  | { readonly kind: 'toggle-closed'; readonly subPathIndex: number }
  | {
      readonly kind: 'remove-vertices';
      readonly vertices: readonly PathVertexRef[];
    }
  | {
      readonly kind: 'translate-vertices';
      readonly vertices: readonly PathVertexRef[];
      readonly dx: number;
      readonly dy: number;
    }
  | {
      readonly kind: 'translate-handle';
      readonly at: PathVertexRef;
      readonly handle: 'in' | 'out';
      readonly dx: number;
      readonly dy: number;
    };

function replaceVertex(
  subPaths: readonly SubPath[],
  at: PathVertexRef,
  update: (vertex: PathVertex) => PathVertex,
): SubPath[] {
  const subPath = subPaths[at.subPathIndex];
  const vertex = subPath?.vertices[at.vertexIndex];
  if (!subPath || !vertex) return [...subPaths];
  const next = [...subPaths];
  const vertices = [...subPath.vertices];
  vertices[at.vertexIndex] = update(vertex);
  next[at.subPathIndex] = { ...subPath, vertices };
  return next;
}

function selectedBySubPath(
  vertices: readonly PathVertexRef[],
): Map<number, Set<number>> {
  const selected = new Map<number, Set<number>>();
  for (const { subPathIndex, vertexIndex } of vertices) {
    const indices = selected.get(subPathIndex) ?? new Set<number>();
    indices.add(vertexIndex);
    selected.set(subPathIndex, indices);
  }
  return selected;
}

function withVertexType(
  vertex: PathVertex,
  vertexType: VertexType,
): PathVertex {
  if (vertexType === 'straight') {
    return { ...vertex, vertexType, handleIn: null, handleOut: null };
  }
  if (!vertex.handleIn && !vertex.handleOut) {
    return {
      ...vertex,
      vertexType,
      handleIn: { x: -DEFAULT_HANDLE_LENGTH, y: 0 },
      handleOut: { x: DEFAULT_HANDLE_LENGTH, y: 0 },
    };
  }
  return { ...vertex, vertexType };
}

function translateHandle(
  vertex: PathVertex,
  handle: 'in' | 'out',
  dx: number,
  dy: number,
): PathVertex {
  const source = handle === 'in' ? vertex.handleIn : vertex.handleOut;
  if (!source) return vertex;
  const moved = { x: source.x + dx, y: source.y + dy };
  const opposite = handle === 'in' ? vertex.handleOut : vertex.handleIn;
  let paired = opposite;
  if (vertex.vertexType === 'mirrored') {
    paired = { x: -moved.x, y: -moved.y };
  } else if (vertex.vertexType === 'asymmetric' && opposite) {
    const oldLength = Math.hypot(opposite.x, opposite.y);
    const newLength = Math.hypot(moved.x, moved.y);
    if (oldLength > 0 && newLength > 0) {
      paired = {
        x: (-moved.x / newLength) * oldLength,
        y: (-moved.y / newLength) * oldLength,
      };
    }
  }
  return handle === 'in'
    ? { ...vertex, handleIn: moved, handleOut: paired }
    : { ...vertex, handleOut: moved, handleIn: paired };
}

/**
 * Apply one semantic edit without mutating the source. Unchanged subpaths and
 * vertices retain identity, so editing one anchor does not copy every vertex.
 * An empty result means every vertex was removed; callers leave edit mode.
 */
export function editPathSubPaths(
  subPaths: readonly SubPath[],
  edit: PathEdit,
): SubPath[] {
  switch (edit.kind) {
    case 'set-vertex':
      return replaceVertex(subPaths, edit.at, (vertex) => {
        const updated = { ...vertex, ...edit.changes };
        return edit.changes.vertexType
          ? withVertexType(updated, edit.changes.vertexType)
          : updated;
      });
    case 'toggle-vertex-type':
      return replaceVertex(subPaths, edit.at, (vertex) =>
        withVertexType(
          vertex,
          vertex.vertexType === 'straight' ||
            (!vertex.handleIn && !vertex.handleOut)
            ? 'mirrored'
            : 'straight',
        ),
      );
    case 'toggle-closed':
      return subPaths.map((subPath, index) =>
        index === edit.subPathIndex
          ? { ...subPath, closed: !subPath.closed }
          : subPath,
      );
    case 'remove-vertices': {
      const selected = selectedBySubPath(edit.vertices);
      return subPaths.flatMap((subPath, index) => {
        const indices = selected.get(index);
        if (!indices) return [subPath];
        const vertices = subPath.vertices.filter(
          (_, vertexIndex) => !indices.has(vertexIndex),
        );
        return vertices.length > 0 ? [{ ...subPath, vertices }] : [];
      });
    }
    case 'translate-vertices': {
      const next = [...subPaths];
      const copied = new Map<number, PathVertex[]>();
      let currentSubPathIndex = -1;
      let sourceVertices: PathVertex[] | undefined;
      let editedVertices: PathVertex[] | undefined;
      for (const { subPathIndex, vertexIndex } of edit.vertices) {
        if (subPathIndex !== currentSubPathIndex) {
          currentSubPathIndex = subPathIndex;
          const subPath = subPaths[subPathIndex];
          sourceVertices = subPath?.vertices;
          editedVertices = copied.get(subPathIndex);
          if (subPath && !editedVertices) {
            editedVertices = [...subPath.vertices];
            copied.set(subPathIndex, editedVertices);
            next[subPathIndex] = { ...subPath, vertices: editedVertices };
          }
        }
        const vertex = sourceVertices?.[vertexIndex];
        if (!vertex || !editedVertices) continue;
        editedVertices[vertexIndex] = {
          handleIn: vertex.handleIn,
          handleOut: vertex.handleOut,
          vertexType: vertex.vertexType,
          x: vertex.x + edit.dx,
          y: vertex.y + edit.dy,
        };
      }
      return next;
    }
    case 'translate-handle':
      return replaceVertex(subPaths, edit.at, (vertex) =>
        translateHandle(vertex, edit.handle, edit.dx, edit.dy),
      );
  }
}
