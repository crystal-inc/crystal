import {
  createNode,
  createStandaloneTextFragment,
  textFragmentToPmJson,
  type BaseNode,
  type NodeComponents,
  type NodeType,
  type TextDocJson,
} from '@repo/engine/nodes';
import { validateNativeSceneComponents } from '@repo/engine/serialization';
import type { LocalSceneComponentPatch } from '@repo/engine/scene';
import { DRAG_LIFT_CARRIER } from '@repo/renderer/core/PresenceProvider';
import type {
  AuthoredScenePreview,
  AuthoredDocumentPreview,
  GestureKind,
  GesturePresence,
  RemoteCollaborator,
} from '@repo/renderer';
import {
  MAX_COLLABORATION_PREVIEW_ENTRIES,
  type CollaborationGesture,
  type CollaborationJson,
} from '@repo/api-contracts';
import * as Y from 'yjs';

const gestureKinds: ReadonlySet<string> = new Set<GestureKind>([
  'drag',
  'creation',
  'local-transform',
  'resize',
  'rotate',
  'scale',
  'corner-radius',
]);
const defaults = {
  transform: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
  appearance: {
    opacity: 1,
    visible: true,
    locked: false,
    blendMode: 'normal' as const,
  },
};

function jsonValue(value: unknown): CollaborationJson {
  if (value instanceof Y.XmlFragment)
    return jsonValue(textFragmentToPmJson(value));
  if (value === null || typeof value === 'boolean' || typeof value === 'string')
    return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (Array.isArray(value)) return value.map(jsonValue);
  if (
    value &&
    typeof value === 'object' &&
    (Object.getPrototypeOf(value) === Object.prototype ||
      Object.getPrototypeOf(value) === null)
  ) {
    const entries = Object.entries(value).filter(
      ([, item]) => item !== undefined,
    );
    return Object.fromEntries(
      entries.map(([key, item]) => [key, jsonValue(item)]),
    );
  }
  throw new Error('UNSERIALIZABLE_AUTHORED_PREVIEW');
}
export function serializeComponents(
  components: Partial<NodeComponents> | LocalSceneComponentPatch,
): Record<string, CollaborationJson> {
  return Object.fromEntries(
    Object.entries(components)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => [key, jsonValue(value)]),
  );
}
/**
 * Refuse a preview the protocol cannot carry BEFORE serializing it. The schema
 * would refuse it anyway, but only after every entry had been serialized and
 * validated — on each frame of a drag carrying more than the cap.
 */
function admitPreviewEntries(count: number): void {
  if (count > MAX_COLLABORATION_PREVIEW_ENTRIES)
    throw new Error(TOO_MANY_ENTRIES);
}

const TOO_MANY_ENTRIES = 'TOO_MANY_AUTHORED_PREVIEW_ENTRIES';

/** Whether `error` is a preview refused for carrying more entries than the protocol allows. */
export function isPreviewOverEntryLimit(error: unknown): boolean {
  return error instanceof Error && error.message === TOO_MANY_ENTRIES;
}

export function encodeGesture(
  presence: GesturePresence,
  seq: number,
): CollaborationGesture {
  admitPreviewEntries(presence.overrides.size);
  return {
    id: presence.gestureId,
    seq,
    kind: presence.kind,
    overrides: Object.fromEntries(
      [...presence.overrides].map(([id, value]) => [
        id,
        serializeComponents(value),
      ]),
    ),
  };
}
export function encodeAuthoredPreview(
  preview: AuthoredScenePreview,
  seq: number,
): CollaborationGesture {
  admitPreviewEntries(
    preview.overrides.size +
      preview.ghosts.length +
      preview.hiddenNodeIds.length +
      preview.reparents.length +
      preview.reorders.length,
  );
  return {
    id: preview.previewId,
    seq,
    kind: 'scene',
    overrides: Object.fromEntries(
      [...preview.overrides].map(([id, value]) => [
        id,
        serializeComponents(value),
      ]),
    ),
    ghosts: preview.ghosts.map(({ node, parentId, index }) => ({
      id: node.id,
      type: node.type,
      name: node.name,
      parentId,
      components: serializeComponents(node.components),
      ...(index ? { index } : {}),
    })),
    hiddenIds: [...preview.hiddenNodeIds],
    reparents: preview.reparents.map(({ nodeId, parentId, index }) => ({
      nodeId,
      parentId,
      ...(index ? { index } : {}),
    })),
    reorders: preview.reorders.map(({ nodeId, index }) => ({
      nodeId,
      order: index,
    })),
  };
}

/** Retain the authored movement when the wire cannot afford its affine carriers. */
export function omitDragLiftCarriers(
  preview: AuthoredScenePreview,
): AuthoredScenePreview | undefined {
  const carriers = new Map(
    preview.ghosts
      .filter(({ node }) => DRAG_LIFT_CARRIER in node)
      .map((ghost) => [ghost.node.id, ghost]),
  );
  if (carriers.size === 0) return undefined;
  const parentWithoutCarrier = <
    Entry extends { parentId: string | null; index?: string },
  >(
    entry: Entry,
  ): Entry => {
    let { parentId, index } = entry;
    while (parentId !== null) {
      const carrier = carriers.get(parentId);
      if (!carrier) break;
      ({ parentId, index } = carrier);
    }
    return parentId === entry.parentId ? entry : { ...entry, parentId, index };
  };
  return {
    ...preview,
    overrides: new Map(
      [...preview.overrides].filter(([id]) => !carriers.has(id)),
    ),
    ghosts: preview.ghosts
      .filter(({ node }) => !carriers.has(node.id))
      .map(parentWithoutCarrier),
    hiddenNodeIds: preview.hiddenNodeIds.filter((id) => !carriers.has(id)),
    reparents: preview.reparents
      .filter(({ nodeId }) => !carriers.has(nodeId))
      .map(parentWithoutCarrier),
    reorders: preview.reorders.filter(({ nodeId }) => !carriers.has(nodeId)),
  };
}

export function encodeDocumentPreview(
  preview: AuthoredDocumentPreview,
  seq: number,
): CollaborationGesture {
  if (preview.pages.size > 64)
    throw new Error('TOO_MANY_AUTHORED_PREVIEW_PAGES');
  let count = 0;
  const pageScenes: NonNullable<CollaborationGesture['pageScenes']> = [];
  for (const [pageId, frame] of preview.pages) {
    count +=
      frame.overrides.size +
      frame.ghosts.length +
      frame.hiddenNodeIds.length +
      frame.reparents.length +
      frame.reorders.length;
    admitPreviewEntries(count);
    const {
      id: _id,
      seq: _seq,
      kind: _kind,
      ...scene
    } = encodeAuthoredPreview({ ...frame, previewId: preview.previewId }, seq);
    pageScenes.push({ pageId, scene });
  }
  return {
    id: preview.previewId,
    seq,
    kind: 'scene',
    overrides: {},
    pageScenes,
  };
}

/** Addressed bodies are independent from the actual view's page-scoped chrome. */
export function selectPagePreview(
  gesture: CollaborationGesture,
  originPageId: string,
  pageId: string,
): CollaborationGesture | undefined {
  const addressed = gesture.pageScenes?.find(
    (entry) => entry.pageId === pageId,
  );
  if (addressed)
    return {
      id: gesture.id,
      seq: gesture.seq,
      kind: 'scene',
      ...addressed.scene,
    };
  if (originPageId === pageId && !gesture.pageScenes) return gesture;
  return undefined;
}

/** One authored gesture may carry topology/local geometry and world-space movement. */
export function encodeCombinedPreview(
  preview: AuthoredScenePreview,
  presence: GesturePresence,
  seq: number,
): CollaborationGesture {
  if (preview.previewId !== presence.gestureId)
    throw new Error('COMPOUND_PREVIEW_IDENTITY_MISMATCH');
  const scene = encodeAuthoredPreview(preview, seq);
  return {
    ...scene,
    ...encodeGesture(presence, seq),
    sceneOverrides: scene.overrides,
  };
}

/** Validate the effective full component value before a network patch reaches renderer consumers. */
function decodePatch(
  patch: Record<string, CollaborationJson>,
  base: NodeComponents,
  sparse = false,
): LocalSceneComponentPatch {
  const serialized = serializeComponents(base);
  const merged: Record<string, unknown> = { ...serialized };
  for (const [key, value] of Object.entries(patch)) {
    if (!value || Array.isArray(value) || typeof value !== 'object')
      throw new Error('INVALID_PREVIEW_COMPONENT');
    const previous = serialized[key];
    merged[key] = {
      ...(previous && !Array.isArray(previous) && typeof previous === 'object'
        ? previous
        : {}),
      ...value,
    };
  }
  validateNativeSceneComponents(merged, 'Collaboration preview');
  const result: Record<string, unknown> = {};
  for (const key of Object.keys(patch)) {
    if (key === 'text') {
      const text = merged.text;
      if (!text || typeof text !== 'object' || !('doc' in text))
        throw new Error('INVALID_PREVIEW_TEXT');
      result.text = {
        ...(sparse ? (patch.text as object) : text),
        doc:
          patch.text &&
          typeof patch.text === 'object' &&
          !Array.isArray(patch.text) &&
          'doc' in patch.text
            ? createStandaloneTextFragment(text.doc as TextDocJson)
            : (base.text?.doc ??
              createStandaloneTextFragment(text.doc as TextDocJson)),
      };
    } else result[key] = sparse ? patch[key] : merged[key];
  }
  // The assertion above validates all component values; reconstructing text restores the runtime-only field.
  return result as LocalSceneComponentPatch;
}

export function decodeRemotePreview(
  gesture: CollaborationGesture,
  pageId: string,
  resolve?: (pageId: string, nodeId: string) => BaseNode | undefined,
): Pick<RemoteCollaborator, 'gesture' | 'scenePreview'> {
  try {
    const ghosts: AuthoredScenePreview['ghosts'][number][] = [];
    const ghostById = new Map<string, BaseNode>();
    for (const ghost of gesture.ghosts ?? []) {
      const template = createNode(ghost.type as NodeType);
      const patch = decodePatch(ghost.components, template.components);
      const node: BaseNode = {
        ...template,
        id: ghost.id,
        name: ghost.name,
        parentId: ghost.parentId,
        components: { ...template.components, ...patch } as NodeComponents,
      };
      ghostById.set(node.id, node);
      ghosts.push({
        node,
        parentId: ghost.parentId,
        ...(ghost.index ? { index: ghost.index } : {}),
      });
    }
    const decodeOverrides = (
      source: Record<string, Record<string, CollaborationJson>>,
      sparse: boolean,
    ) => {
      const overrides = new Map<string, LocalSceneComponentPatch>();
      for (const [id, value] of Object.entries(source)) {
        const base = ghostById.get(id) ?? resolve?.(pageId, id);
        if (resolve && !base) continue;
        overrides.set(
          id,
          decodePatch(value, base?.components ?? defaults, sparse),
        );
      }
      return overrides;
    };
    const overrides = decodeOverrides(
      gesture.overrides,
      gesture.kind === 'scene',
    );
    const sceneOverrides =
      gesture.kind === 'scene'
        ? overrides
        : decodeOverrides(gesture.sceneOverrides ?? {}, true);
    const scenePreview: AuthoredScenePreview = {
      previewId: gesture.id,
      overrides: sceneOverrides,
      ghosts,
      hiddenNodeIds: gesture.hiddenIds ?? [],
      reparents: gesture.reparents ?? [],
      reorders: (gesture.reorders ?? []).map(({ nodeId, order }) => ({
        nodeId,
        index: order,
      })),
    };
    if (gesture.kind !== 'scene' && gestureKinds.has(gesture.kind)) {
      const hasScene =
        sceneOverrides.size +
          ghosts.length +
          scenePreview.hiddenNodeIds.length +
          scenePreview.reparents.length +
          scenePreview.reorders.length >
        0;
      return {
        gesture: {
          gestureId: gesture.id,
          kind: gesture.kind as GestureKind,
          nodeIds: [...overrides.keys()],
          overrides: overrides as ReadonlyMap<string, Partial<NodeComponents>>,
        },
        ...(hasScene ? { scenePreview } : {}),
      };
    }
    if (gesture.kind !== 'scene') return {};
    return { scenePreview };
  } catch {
    return {};
  }
}
