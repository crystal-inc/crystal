import { scanDocFonts, textFragmentToPmJson } from '@repo/engine/nodes';
import type { SceneGraph } from '@repo/engine/scene';
import {
  decodeNativeSceneResourceBundle,
  decodeNativeSceneSnapshot,
  parseNativeSceneSnapshot,
  type NativeSceneResourceBundleV1,
  type NativeSceneSnapshotV2,
} from '@repo/engine/serialization';
import { WorkspaceDoc } from '../doc/WorkspaceDoc';
import type { WorkspacePage } from '../doc/WorkspacePage';
import { findReferences, type Variable } from '@repo/engine/variables';
import { identityKeyedVariableSet } from './variableSetResourceShape';

export interface NativeSnapshotWorkspace {
  readonly workspace: WorkspaceDoc;
  readonly page: WorkspacePage;
  readonly dispose: () => Promise<void>;
}

/**
 * Hydrate canonical native scene data into a fresh, in-memory workspace.
 * Both engine-owned decoders run before the workspace exists, so malformed
 * hashes/references cannot cause even a partial document write.
 */
export async function createWorkspaceFromNativeSnapshot(
  snapshotInput: unknown,
  resourcesInput: unknown,
): Promise<NativeSnapshotWorkspace> {
  const snapshot: NativeSceneSnapshotV2 =
    parseNativeSceneSnapshot(snapshotInput);
  const decodedGraph = decodeNativeSceneSnapshot(snapshot);
  let resources: NativeSceneResourceBundleV1;
  try {
    resources = decodeNativeSceneResourceBundle(resourcesInput);
    validateNativeSnapshotResourceClosure(decodedGraph, resources);
  } catch (cause) {
    decodedGraph.destroy();
    throw cause;
  }

  const workspace = await WorkspaceDoc.createEphemeral({
    workspaceId: `native-snapshot-${crypto.randomUUID()}`,
    workspaceName: 'Native snapshot',
  });
  const page = workspace.getPages()[0]!;

  try {
    await workspace.ephemeral(() => {
      for (const setId of workspace.variableStore.getSets().keys()) {
        workspace.variableStore.removeSet(setId);
      }

      for (const nodeSnapshot of snapshot.nodes) {
        const node = decodedGraph.getNode(nodeSnapshot.id);
        if (!node)
          throw new Error(
            `Decoded snapshot is missing node "${nodeSnapshot.id}"`,
          );
        page.sceneGraph.addNode(node, node.parentId);
      }

      for (const font of resources.fonts) {
        workspace.addFont({
          id: font.id,
          family: font.family,
          weight: font.weight,
          italic: font.style === 'italic',
          bytes: Uint8Array.from(font.bytes),
        });
      }
      for (const image of resources.images) {
        workspace.addImage(image.id, Uint8Array.from(image.bytes));
      }
      for (const set of resources.variableSets) {
        // A resource bundle addresses variables by PATH — identity is
        // workspace-local and deliberately absent from the portable, content-
        // hashed wire shape. Hydration therefore allocates one fresh id per
        // path and hands the store its id-keyed record.
        const variablesByPath = structuredClone(set.variables) as Record<
          string,
          Variable
        >;
        const result = workspace.variableStore.addSet(
          identityKeyedVariableSet(
            set.id,
            set.name,
            variablesByPath,
            workspace.variableStore.allocateVariableIdentities(
              Object.keys(variablesByPath).length,
            ),
          ),
        );
        if (!result.ok) {
          throw new Error(
            `Native snapshot variable set "${set.id}" was rejected: ${result.reason}`,
          );
        }
      }
      for (const mode of resources.variableModes) {
        workspace.variableStore.addVariableMode({
          id: mode.id,
          name: mode.name,
          group: mode.group,
          selectedSets: mode.selectedSets.map((selected) => ({ ...selected })),
        });
      }
      for (const collection of resources.variableCollections) {
        workspace.variableStore.addVariableCollection({
          id: collection.id,
          name: collection.name,
          modeIds: [...collection.modeIds],
        });
      }
      for (const active of resources.activeVariableModes) {
        workspace.variableStore.setActiveVariableMode(
          active.collectionId,
          active.modeId,
        );
      }
    });
  } catch (cause) {
    await workspace.destroy();
    throw cause;
  } finally {
    decodedGraph.destroy();
  }

  let disposed = false;
  return Object.freeze({
    workspace,
    page,
    dispose: async () => {
      if (disposed) return;
      disposed = true;
      await workspace.destroy();
    },
  });
}

interface PmNodeJson {
  readonly marks?: readonly {
    readonly attrs?: { readonly variableRef?: unknown };
  }[];
  readonly content?: readonly PmNodeJson[];
}

export function validateNativeSnapshotResourceClosure(
  graph: SceneGraph,
  resources: NativeSceneResourceBundleV1,
): void {
  const imageIds = new Set(resources.images.map(({ id }) => id));
  const variablePaths = new Set(
    resources.variableSets.flatMap(({ variables }) => Object.keys(variables)),
  );
  const modesById = new Map(
    resources.variableModes.map((mode) => [mode.id, mode]),
  );
  const collectionsById = new Map(
    resources.variableCollections.map((collection) => [
      collection.id,
      collection,
    ]),
  );

  const requireImage = (id: string, nodeId: string): void => {
    if (!imageIds.has(id)) {
      throw new Error(`Node "${nodeId}" references missing image "${id}"`);
    }
  };
  const requireVariable = (path: string, nodeId: string): void => {
    if (!variablePaths.has(path)) {
      throw new Error(`Node "${nodeId}" references missing variable "${path}"`);
    }
  };
  const collectTextVariableRefs = (
    value: PmNodeJson,
    out: Set<string>,
  ): void => {
    for (const mark of value.marks ?? []) {
      const reference = mark.attrs?.variableRef;
      if (typeof reference === 'string' && reference.length > 0)
        out.add(reference);
    }
    for (const child of value.content ?? [])
      collectTextVariableRefs(child, out);
  };

  for (const node of graph.getAllNodes().values()) {
    if (node.components.image) requireImage(node.components.image.src, node.id);
    for (const item of [
      ...(node.components.fills?.fills ?? []),
      ...(node.components.strokes?.strokes ?? []),
    ]) {
      if (item.paint.type === 'image')
        requireImage(item.paint.imageHash, node.id);
    }

    for (const source of Object.values(
      node.components.valueSources?.sources ?? {},
    )) {
      for (const path of findReferences(source.source))
        requireVariable(path, node.id);
    }
    if (node.components.text) {
      const references = new Set<string>();
      collectTextVariableRefs(
        textFragmentToPmJson(node.components.text.doc) as PmNodeJson,
        references,
      );
      for (const path of references) requireVariable(path, node.id);
    }

    for (const [collectionId, modeId] of Object.entries(
      node.components.variableModeOverrides?.overrides ?? {},
    )) {
      const collection = collectionsById.get(collectionId);
      if (!collection) {
        throw new Error(
          `Node "${node.id}" references missing variable collection "${collectionId}"`,
        );
      }
      if (!modesById.has(modeId) || !collection.modeIds.includes(modeId)) {
        throw new Error(
          `Node "${node.id}" references missing variable mode "${modeId}"`,
        );
      }
    }
  }

  const availableFonts = new Set(
    resources.fonts.map(
      ({ family, weight, style }) =>
        `${family}\u0000${weight}\u0000${style === 'italic' ? '1' : '0'}`,
    ),
  );
  for (const { family, weight, italic } of scanDocFonts(graph)) {
    const key = `${family}\u0000${weight}\u0000${italic ? '1' : '0'}`;
    if (!availableFonts.has(key)) {
      throw new Error(
        `Snapshot references missing font "${family}" ${weight} ${italic ? 'italic' : 'normal'}`,
      );
    }
  }
}
