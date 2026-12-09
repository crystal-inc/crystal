import { createSceneOverrideImageLookup } from '../resources/imageReferences';
import {
  nodeImageKeysOfText,
  scanTextDocFonts,
  textFragmentToPmJson,
  type TextDocJson,
} from '@repo/engine/nodes';
import type { SceneGraph } from '@repo/engine/scene';
import type { ProgramDefinition } from '@repo/paint';
import {
  decodeNativeSceneResourceBundle,
  decodeNativeSceneSnapshot,
  reanchorNativeInstanceTextRanges,
  parseNativeSceneSnapshot,
  type CandidateResourceManifestV1,
  type NativeSceneResourceBundleV2,
  type NativeSceneSnapshotV4,
} from '@repo/engine/serialization';
import { WorkspaceDoc } from '../design-document/WorkspaceDoc';
import type { WorkspacePage } from '../design-document/WorkspacePage';
import {
  findReferences,
  TokenDataValidationError,
  type TokenSetStatus,
  type Token,
} from '@repo/engine/tokens';
import { identityKeyedTokenSet } from './tokenSetResourceShape';
import {
  isPreparedCandidateResourceBundle,
  type PreparedCandidateResourceBundleV1,
} from '../operations/candidate/preparedCandidateResourceStore';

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
  return createWorkspaceFromValidatedSnapshot(
    snapshotInput,
    decodeNativeSceneResourceBundle(resourcesInput),
    null,
  );
}

/** Hydrate a descriptor-backed candidate through its opaque resident-body sidecar. */
export async function createWorkspaceFromPreparedCandidateSnapshot(
  snapshotInput: unknown,
  resources: PreparedCandidateResourceBundleV1,
): Promise<NativeSnapshotWorkspace> {
  if (!isPreparedCandidateResourceBundle(resources)) {
    throw new Error('Prepared candidate resources are not trusted');
  }
  return createWorkspaceFromValidatedSnapshot(
    snapshotInput,
    resources.manifest,
    resources,
  );
}

async function createWorkspaceFromValidatedSnapshot(
  snapshotInput: unknown,
  resources: NativeSceneResourceBundleV2 | CandidateResourceManifestV1,
  prepared: PreparedCandidateResourceBundleV1 | null,
): Promise<NativeSnapshotWorkspace> {
  const snapshot: NativeSceneSnapshotV4 =
    parseNativeSceneSnapshot(snapshotInput);
  const decodedGraph = decodeNativeSceneSnapshot(snapshot);
  try {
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
      for (const setId of workspace.tokenStore.getSets().keys()) {
        workspace.tokenStore.removeSet(setId);
      }

      for (const nodeSnapshot of snapshot.nodes) {
        const node = decodedGraph.getNode(nodeSnapshot.id);
        if (!node)
          throw new Error(
            `Decoded snapshot is missing node "${nodeSnapshot.id}"`,
          );
        page.sceneGraph.addNode(node, node.parentId);
      }
      reanchorNativeInstanceTextRanges(page.sceneGraph);

      if (prepared !== null) {
        workspace.installPreparedCandidateResources(prepared);
      }
      for (const font of prepared === null ? resources.fonts : []) {
        const bytes = Uint8Array.from(
          (font as NativeSceneResourceBundleV2['fonts'][number]).bytes,
        );
        workspace.addFont({
          id: font.id,
          family: font.family,
          weight: font.weight,
          italic: font.style === 'italic',
          bytes,
        });
      }
      for (const image of prepared === null ? resources.images : []) {
        const bytes = Uint8Array.from(
          (image as NativeSceneResourceBundleV2['images'][number]).bytes,
        );
        workspace.addImage(image.id, bytes);
      }
      // The bundle validator guarantees a status per Set, so a missing one is
      // a broken invariant rather than a default to fall back on. It is the
      // bundle's own relation that failed, so it is reported in the engine's
      // structured vocabulary for that — a caller can discriminate on
      // `failure.reason` instead of matching a message.
      const requireStatus = (setId: string): TokenSetStatus => {
        const status = resources.tokenSetStatuses[setId];
        if (status === undefined) {
          throw new TokenDataValidationError({
            reason: 'InvalidRelation',
            field: 'resourceBundle.tokenSetStatuses',
            value: setId,
          });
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
        const tokensByPath = structuredClone(set.tokens) as Record<
          string,
          Token
        >;
        // The status is seeded as part of CREATING the Set. Asserting it
        // afterwards would go through the manual-override write, which clears
        // every active Token Theme — correct for a designer changing a status
        // by hand, wrong for hydration, and correct here today only because
        // this loop happens to run before the active Token Themes are selected.
        const result = workspace.tokenStore.addSet(
          identityKeyedTokenSet(
            set.id,
            set.name,
            tokensByPath,
            workspace.tokenStore.allocateTokenIdentities(
              Object.keys(tokensByPath).length,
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
        workspace.tokenStore.addTokenTheme({
          id: mode.id,
          name: mode.name,
          groupId: mode.themeGroupId,
          sets: mode.tokenSetStatuses.map(({ tokenSetId, status }) => ({
            setId: tokenSetId,
            status,
          })),
        });
      }
      for (const collection of resources.themeGroups) {
        workspace.tokenStore.addTokenThemeGroup({
          id: collection.id,
          name: collection.name,
          themeIds: [...collection.themeIds],
        });
      }
      for (const active of resources.activeThemes) {
        workspace.tokenStore.setActiveTokenTheme(
          active.themeGroupId,
          active.themeId,
        );
      }
      // The definitions the snapshot's program fills and effects name. The
      // bundle validator already checked each; `contentHash` is the bundle's
      // own wire field, not part of a definition. A candidate manifest carries
      // no programs.
      const programs =
        resources.schemaVersion === 2 ? (resources.programs ?? []) : [];
      for (const { contentHash: _hash, ...definition } of programs) {
        workspace.programs.upsert(
          structuredClone(definition) as ProgramDefinition,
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
    readonly attrs?: { readonly tokenRef?: unknown };
  }[];
  readonly content?: readonly PmNodeJson[];
}

export function validateNativeSnapshotResourceClosure(
  graph: SceneGraph,
  resources: NativeSceneResourceBundleV2 | CandidateResourceManifestV1,
): void {
  const imageIds = new Set(resources.images.map(({ id }) => id));
  const tokenPaths = new Set(
    resources.tokenSets.flatMap(({ tokens }) => Object.keys(tokens)),
  );
  const modesById = new Map(resources.themes.map((mode) => [mode.id, mode]));
  const collectionsById = new Map(
    resources.themeGroups.map((collection) => [collection.id, collection]),
  );

  const requireImage = (id: string, nodeId: string): void => {
    if (!imageIds.has(id)) {
      throw new Error(`Node "${nodeId}" references missing image "${id}"`);
    }
  };
  const requireToken = (path: string, nodeId: string): void => {
    if (!tokenPaths.has(path)) {
      throw new Error(`Node "${nodeId}" references missing Token "${path}"`);
    }
  };
  const collectTextTokenRefs = (value: PmNodeJson, out: Set<string>): void => {
    for (const mark of value.marks ?? []) {
      const reference = mark.attrs?.tokenRef;
      if (typeof reference === 'string' && reference.length > 0)
        out.add(reference);
    }
    for (const child of value.content ?? []) collectTextTokenRefs(child, out);
  };

  const usedFonts = new Map<string, string>();
  const overrideImages = createSceneOverrideImageLookup(graph);
  for (const node of graph.getAllNodes().values()) {
    // One read of the text body serves images, Token marks and fonts.
    const text: TextDocJson | undefined = node.components.text
      ? textFragmentToPmJson(node.components.text.doc)
      : undefined;
    if (node.components.image) requireImage(node.components.image.src, node.id);
    for (const key of nodeImageKeysOfText(node, text, { overrides: false }))
      requireImage(key, node.id);
    for (const [key, use] of overrideImages(node)) {
      if (use !== 'dormant' && !key.startsWith('data:'))
        requireImage(key, node.id);
    }

    for (const source of Object.values(
      node.components.valueSources?.sources ?? {},
    )) {
      for (const path of findReferences(source.source))
        requireToken(path, node.id);
    }
    if (text) {
      const references = new Set<string>();
      collectTextTokenRefs(text as PmNodeJson, references);
      for (const path of references) requireToken(path, node.id);
      for (const { family, weight, italic } of scanTextDocFonts(text))
        usedFonts.set(
          `${family}\u0000${weight}\u0000${italic ? '1' : '0'}`,
          `"${family}" ${weight} ${italic ? 'italic' : 'normal'}`,
        );
    }

    for (const [themeGroupId, themeId] of Object.entries(
      node.components.themeOverrides?.overrides ?? {},
    )) {
      const collection = collectionsById.get(themeGroupId);
      if (!collection) {
        throw new Error(
          `Node "${node.id}" references missing Theme Group "${themeGroupId}"`,
        );
      }
      if (!modesById.has(themeId) || !collection.themeIds.includes(themeId)) {
        throw new Error(
          `Node "${node.id}" references missing Theme "${themeId}"`,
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
  for (const [key, label] of usedFonts) {
    if (!availableFonts.has(key)) {
      throw new Error(`Snapshot references missing font ${label}`);
    }
  }
}
