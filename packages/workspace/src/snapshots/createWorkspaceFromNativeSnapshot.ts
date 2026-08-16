import { scanDocFonts, textFragmentToPmJson } from '@repo/engine/nodes';
import type { SceneGraph } from '@repo/engine/scene';
import {
  decodeNativeSceneResourceBundle,
  decodeNativeSceneSnapshot,
  parseNativeSceneSnapshot,
  type NativeSceneResourceBundleV2,
  type NativeSceneSnapshotV4,
} from '@repo/engine/serialization';
import { WorkspaceDoc } from '../doc/WorkspaceDoc';
import type { WorkspacePage } from '../doc/WorkspacePage';
import {
  findReferences,
  type TokenSetStatus,
  type Variable,
} from '@repo/engine/variables';
import { identityKeyedTokenSet } from './variableSetResourceShape';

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
  const snapshot: NativeSceneSnapshotV4 =
    parseNativeSceneSnapshot(snapshotInput);
  const decodedGraph = decodeNativeSceneSnapshot(snapshot);
  let resources: NativeSceneResourceBundleV2;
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
      // The bundle validator guarantees a status per Set, so a missing one is
      // a broken invariant rather than a default to fall back on.
      const requireStatus = (setId: string): TokenSetStatus => {
        const status = resources.tokenSetStatuses[setId];
        if (status === undefined) {
          throw new Error(
            `Native snapshot resource bundle has no status for Token Set "${setId}"`,
          );
        }
        return status;
      };
      const tokenSetsById = new Map(
        resources.tokenSets.map((set) => [set.id, set] as const),
      );
      for (const setId of resources.tokenSetOrder) {
        const set = tokenSetsById.get(setId)!;
        // A resource bundle addresses Tokens by path — identity is
        // workspace-local and deliberately absent from the portable, content-
        // hashed wire shape. Hydration therefore allocates one fresh id per
        // path and hands the store its id-keyed record.
        const variablesByPath = structuredClone(set.tokens) as Record<
          string,
          Variable
        >;
        // The status is seeded as part of CREATING the Set. Asserting it
        // afterwards would go through the manual-override write, which clears
        // every active Theme — correct for a designer changing a status by
        // hand, wrong for hydration, and correct here today only because this
        // loop happens to run before the active Themes are selected.
        const result = workspace.variableStore.addSet(
          identityKeyedTokenSet(
            set.id,
            set.name,
            variablesByPath,
            workspace.variableStore.allocateVariableIdentities(
              Object.keys(variablesByPath).length,
            ),
          ),
          { status: requireStatus(set.id) },
        );
        if (!result.ok) {
          throw new Error(
            `Native snapshot Token Set "${set.id}" was rejected: ${result.reason}`,
          );
        }
      }
      for (const mode of resources.themes) {
        workspace.variableStore.addVariableMode({
          id: mode.id,
          name: mode.name,
          group: mode.themeGroupName,
          selectedSets: mode.tokenSetStatuses.map(({ tokenSetId, status }) => ({
            setId: tokenSetId,
            status,
          })),
        });
      }
      for (const collection of resources.themeGroups) {
        workspace.variableStore.addVariableCollection({
          id: collection.id,
          name: collection.name,
          modeIds: [...collection.themeIds],
        });
      }
      for (const active of resources.activeThemes) {
        workspace.variableStore.setActiveVariableMode(
          active.themeGroupId,
          active.themeId,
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
  resources: NativeSceneResourceBundleV2,
): void {
  const imageIds = new Set(resources.images.map(({ id }) => id));
  const variablePaths = new Set(
    resources.tokenSets.flatMap(({ tokens }) => Object.keys(tokens)),
  );
  const modesById = new Map(
    resources.themes.map((mode) => [mode.id, mode]),
  );
  const collectionsById = new Map(
    resources.themeGroups.map((collection) => [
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
      throw new Error(`Node "${nodeId}" references missing Token "${path}"`);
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
          `Node "${node.id}" references missing Theme Group "${collectionId}"`,
        );
      }
      if (!modesById.has(modeId) || !collection.themeIds.includes(modeId)) {
        throw new Error(
          `Node "${node.id}" references missing Theme "${modeId}"`,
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
