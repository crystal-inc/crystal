import { getParentingConfigByType } from '@repo/engine/nodes';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { sceneSelectionTargets } from '@/features/editor/core/selection/sceneSelection';
import type {
  CanonicalRendererSnapshotV2,
  CanonicalRendererStoreV2,
} from '../checkpoints/canonicalHandoff';
import type { DesignRunDocumentScopeV2 } from '../runtime/designRunSession';
import type {
  DesignRunDestinationOptionV2,
  DesignRunDocumentObservationV2,
  DesignRunDocumentObserverV2,
  DesignRunEvidenceObservationV2,
  DesignRunEvidenceSourceV2,
} from '../runtime/designRunRuntime';

const EMPTY_STRINGS: readonly string[] = Object.freeze([]);

/**
 * What the OPEN document can currently state about a start request.
 *
 * Every member is read from live editor state. An empty list here means the
 * observation is empty — no gesture was made, no reference declared, no
 * constraint written — and never that a value was unavailable and filled in.
 * Values this editor has no way to state at all are absent from the request by
 * construction rather than defaulted: gestures, reference-use declarations and
 * explicit constraints have no capture surface yet, so they are reported empty
 * and the request says so.
 */
export function createEditorDocumentObserver(): DesignRunDocumentObserverV2 {
  const observe = (): DesignRunDocumentObservationV2 => {
    const graph = useSceneStore.getState().graph;
    const selection = useSelectionStore.getState().selection;
    const selectedEntityIds = sceneSelectionTargets(selection)
      .filter((target) => target.kind === 'node')
      .map((target) => target.nodeId);

    const protectedEntityIds: string[] = [];
    const destinations: DesignRunDestinationOptionV2[] = [];
    const ownedRootIds: string[] = [];
    if (graph !== null) {
      // A crystal run owns the page roots the selection lives under, in page
      // order — selecting a heading hands the run the frame it sits in.
      const rootOrder = graph.getRootIds();
      const selectedRoots = new Set<string>();
      for (const nodeId of selectedEntityIds) {
        let cursor = graph.getNode(nodeId);
        while (cursor !== undefined && cursor.parentId !== null)
          cursor = graph.getNode(cursor.parentId);
        if (cursor !== undefined) selectedRoots.add(cursor.id);
      }
      for (const rootId of rootOrder)
        if (selectedRoots.has(rootId)) ownedRootIds.push(rootId);
      for (const [nodeId, node] of graph.getAllNodes()) {
        if (node.components.appearance.locked) protectedEntityIds.push(nodeId);
      }
      for (const rootId of graph.getRootIds()) {
        const node = graph.getNode(rootId);
        if (node === undefined) continue;
        if (!getParentingConfigByType(node.type).acceptsChildren) continue;
        destinations.push(
          Object.freeze({
            optionId: `existing:${rootId}`,
            label: `Existing · ${node.name}`,
            destination: {
              kind: 'EXISTING_ARTBOARD' as const,
              artboardId: rootId,
            },
          }),
        );
      }
      destinations.push(
        Object.freeze({
          optionId: 'new-artboard:root',
          label: 'New artboard on this page',
          destination: { kind: 'NEW_ARTBOARD' as const, parentId: null },
        }),
      );
    }

    const logicalPageId = useActivePageStore.getState().activePageId;
    return Object.freeze({
      ...(logicalPageId === null ? {} : { logicalPageId }),
      requestedScope: Object.freeze({
        mode: 'GREENFIELD' as const,
        entityIds: EMPTY_STRINGS as string[],
      }),
      selectedEntityIds: Object.freeze(selectedEntityIds),
      ownedRootIds: Object.freeze(ownedRootIds),
      gestureInputs: Object.freeze([]),
      references: Object.freeze([]),
      protectedEntityIds: Object.freeze(protectedEntityIds),
      explicitConstraints: Object.freeze([]),
      destinations: Object.freeze(destinations),
    });
  };

  return Object.freeze({
    getSnapshot: () => observe(),
    subscribe(_scope: DesignRunDocumentScopeV2, listener: () => void) {
      const unsubscribePage = useActivePageStore.subscribe(listener);
      const unsubscribeScene = useSceneStore.subscribe(listener);
      const unsubscribeSelection = useSelectionStore.subscribe(listener);
      return () => {
        unsubscribePage();
        unsubscribeScene();
        unsubscribeSelection();
      };
    },
  });
}

/**
 * An evidence source for a shell that cannot attach evidence yet.
 *
 * It reports an empty attachment set because this application has no upload
 * surface, and it owns the pending request identity so that the moment one is
 * added, the uploaded ref and the started run agree about which request they
 * belong to. It is named for what it is so nobody mistakes it for a store that
 * looked and found nothing.
 */
export function createNoEvidenceAttachmentSource(
  createRequestId: () => string,
): DesignRunEvidenceSourceV2 {
  const requestIds = new Map<string, string>();
  const key = (scope: DesignRunDocumentScopeV2) =>
    `${scope.workspaceId}:${scope.documentId}`;

  const requestIdFor = (scope: DesignRunDocumentScopeV2): string => {
    const existing = requestIds.get(key(scope));
    if (existing !== undefined) return existing;
    const created = createRequestId();
    requestIds.set(key(scope), created);
    return created;
  };

  return Object.freeze({
    getSnapshot: (
      scope: DesignRunDocumentScopeV2,
    ): DesignRunEvidenceObservationV2 =>
      Object.freeze({
        requestId: requestIdFor(scope),
        selected: Object.freeze([]),
        available: Object.freeze([]),
        refs: Object.freeze([]),
      }),
    subscribe: () => () => undefined,
    select: () => undefined,
    remove: () => undefined,
    rotateRequest: (scope: DesignRunDocumentScopeV2) => {
      requestIds.set(key(scope), createRequestId());
    },
  });
}

/**
 * A renderer observation that has seen nothing.
 *
 * The canonical handoff needs an INDEPENDENT witness that this platform is
 * presenting the committed document. Where no such witness exists, the honest
 * answer is that nothing was observed — the handoff then settles as
 * `COMMITTED_SYNCING` and reconciles, rather than reporting a handoff it never
 * saw. Deriving this from the collaboration head would make the handoff check
 * one observation twice and call it two.
 */
export function createUnobservedCanonicalRenderer(
  documentId: string,
): CanonicalRendererStoreV2 {
  const snapshot: CanonicalRendererSnapshotV2 = Object.freeze({
    documentId,
    generation: null,
    serverSequence: null,
    stateHash: null,
    committedRevision: null,
  });
  return Object.freeze({
    getSnapshot: () => snapshot,
    subscribe: () => () => undefined,
  });
}
