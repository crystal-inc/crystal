/** Exact local dimensions of public Canvas scene DOM, independent of zoom/rotation. */
export interface SceneNodeSizeRequest {
  readonly nodeName: string;
}
export interface SceneNodeSize {
  readonly width: number;
  readonly height: number;
}
export interface SceneNodeSizeResult {
  readonly kind: 'scene-node-local-size';
  readonly nodeName: string;
  readonly size: SceneNodeSize | null;
}
function object(value: unknown, keys: readonly string[]): object {
  if (
    value === null ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).length !== keys.length ||
    keys.some((key) => !Object.hasOwn(value, key))
  )
    throw new Error('Invalid scene node size protocol fields');
  return value;
}
function name(value: unknown): string {
  if (typeof value !== 'string' || !value.trim())
    throw new Error('Scene node size requires an accessible node name');
  return value;
}
function dimension(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0)
    throw new Error('Scene node size requires finite nonnegative dimensions');
  return value;
}
export function parseSceneNodeSizeRequest(
  value: unknown,
): SceneNodeSizeRequest {
  const request = object(value, ['nodeName']);
  return { nodeName: name(Reflect.get(request, 'nodeName')) };
}
export function parseSceneNodeSizeResult(value: unknown): SceneNodeSizeResult {
  const result = object(value, ['kind', 'nodeName', 'size']);
  if (Reflect.get(result, 'kind') !== 'scene-node-local-size')
    throw new Error('Invalid scene node size result kind');
  const size: unknown = Reflect.get(result, 'size');
  const dimensions = size === null ? null : object(size, ['width', 'height']);
  return {
    kind: 'scene-node-local-size',
    nodeName: name(Reflect.get(result, 'nodeName')),
    size:
      dimensions === null
        ? null
        : {
            width: dimension(Reflect.get(dimensions, 'width')),
            height: dimension(Reflect.get(dimensions, 'height')),
          },
  };
}

/** Fixed read-only page operation. No scene model, node identifiers or input coordinates. */
export const SCENE_NODE_SIZE_BODY = String.raw`
if (__operation === "scene-node-local-size") {
  if (!__payload || typeof __payload.nodeName !== "string" || !__payload.nodeName.trim())
    throw new Error("Scene node size requires an accessible node name");
  const trees = Array.from(document.querySelectorAll('[role="main"][aria-label="Canvas"] [role="tree"][aria-label="Canvas scene"]'));
  if (trees.length > 1) throw new Error("Expected exactly one named Canvas scene");
  const matches = trees.length === 0 ? [] : Array.from(trees[0].querySelectorAll('[role="treeitem"][aria-label]'))
    .filter((node) => node.getAttribute("aria-label") === __payload.nodeName);
  if (matches.length > 1) throw new Error("Ambiguous Canvas scene node name: " + JSON.stringify(__payload.nodeName));
  const node = matches[0];
  const read = (axis) => {
    // Inline px dimensions are the mirror's public local box, not its transformed AABB.
    const text = node.style[axis];
    const value = text.endsWith("px") ? Number(text.slice(0, -2)) : NaN;
    if (!Number.isFinite(value) || value < 0) throw new Error("Canvas scene node has no finite local " + axis);
    return value;
  };
  return { kind: "scene-node-local-size", nodeName: __payload.nodeName,
    size: node ? { width: read("width"), height: read("height") } : null };
}
`;
