import * as Y from 'yjs';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { describe, expect, it, vi } from 'vitest';
import type {
  CheckpointArtifactV1,
  ReplayableRunEventV1,
  RunEventFencesV1,
} from '@repo/api-contracts';
import { LocalScene } from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import type {
  CheckpointArtifactExpectationsV2,
  PreparedCheckpointArtifactV2,
} from '@/features/design-agent/checkpointArtifact';
import {
  CheckpointProjectionError,
  createDocumentCheckpointProjectionTarget,
  createCurrentLocalSceneProjectionTarget,
  createCheckpointProjection,
  type CheckpointPublicationV2,
} from '@/features/design-agent/checkpointProjection';
import {
  createDesignRunViewState,
  reduceDesignRunEvent,
} from '@/features/design-agent/designRunReducer';
import {
  checkpointEvent,
  digest,
  snapshot,
  statusEvent,
} from './_eventFixtures';

function publication(
  checkpointId: string,
  sequence: number,
): CheckpointPublicationV2 {
  const checkpointHash = digest(sequence === 1 ? '5' : '7');
  const candidateHash = digest(sequence === 1 ? '6' : '8');
  const fences: RunEventFencesV1 = {
    ...snapshot().fences,
    branchVersion: sequence,
    checkpointHash,
    candidateId: `candidate-${sequence}`,
    candidateHash,
  };
  return Object.freeze({
    runId: 'run-1',
    sequence,
    checkpointId,
    checkpointHash,
    candidateId: `candidate-${sequence}`,
    candidateHash,
    artifactId: `artifact-${sequence}`,
    branchId: 'branch-1',
    fences,
  });
}

function fakeArtifact(checkpointId: string): CheckpointArtifactV1 {
  return { manifest: { checkpointId } } as unknown as CheckpointArtifactV1;
}

function prepared(
  request: CheckpointPublicationV2,
  dispose = vi.fn(),
): PreparedCheckpointArtifactV2 {
  const root = createTestNode('frame');
  root.id = `root-${request.sequence}`;
  root.name = request.checkpointId;
  const child = createTestNode('rect');
  child.id = `child-${request.sequence}`;
  child.name = `child-${request.checkpointId}`;
  child.parentId = root.id;
  return Object.freeze({
    manifest: {
      schemaVersion: 1 as const,
      runId: request.runId,
      checkpointId: request.checkpointId,
      checkpointHash: request.checkpointHash,
      candidateId: request.candidateId,
      candidateHash: request.candidateHash,
      branchId: request.branchId,
      artifactId: request.artifactId ?? `artifact-${request.sequence}`,
      artifactHash: digest('9'),
      placementHash: digest('a'),
      rendererCapabilityId: 'native-scene-v4',
      rootIds: [root.id],
      dependencyHashes: [],
      validationHash: digest('0'),
      fences: request.fences,
      createdAt: '2026-08-31T08:00:00.000Z',
    },
    bounds: { x: 0, y: 0, width: 100, height: 100 },
    ghosts: Object.freeze([
      Object.freeze({ node: root, parentId: null, index: 'a0' }),
      Object.freeze({ node: child, parentId: root.id, index: 'a0' }),
    ]),
    resources: Object.freeze({ resources: Object.freeze([]), dispose }),
    placementHash: digest('a'),
    rendererCapabilityId: 'native-scene-v4',
    dispose,
  });
}

function setup(
  options: Readonly<{
    maxAttempts?: number;
    currentPage?: () => string;
    requirePageIdentity?: boolean;
    prepare?: (
      artifact: unknown,
      expectations: CheckpointArtifactExpectationsV2,
      signal: AbortSignal,
    ) => Promise<PreparedCheckpointArtifactV2>;
    readCheckpoint?: (input: {
      checkpointId: string;
    }) => Promise<CheckpointArtifactV1>;
  }> = {},
) {
  const graph = createStandaloneSceneGraph();
  const localScene = new LocalScene(graph);
  const listeners = new Set<() => void>();
  const readCheckpoint = vi.fn(
    options.readCheckpoint ??
      (async ({ checkpointId }) => fakeArtifact(checkpointId)),
  );
  const prepare = vi.fn(
    options.prepare ??
      (async (_artifact, expectations) =>
        prepared({
          runId: expectations.runId,
          sequence:
            Number(expectations.checkpointId.replace('checkpoint-', '')) || 1,
          checkpointId: expectations.checkpointId,
          checkpointHash: expectations.checkpointHash,
          candidateId: expectations.candidateId,
          candidateHash: expectations.candidateHash,
          artifactId: expectations.artifactId,
          branchId: expectations.branchId,
          fences: expectations.fences ?? snapshot().fences,
        })),
  );
  const sleep = vi.fn(async () => {});
  const projection = createCheckpointProjection({
    gateway: { readCheckpoint },
    artifactPreparer: { prepare },
    getTarget: () => ({ localScene, logicalPageId: options.currentPage?.() }),
    requirePageIdentity: options.requirePageIdentity,
    subscribeTarget: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    retry: {
      maxAttempts: options.maxAttempts ?? 1,
      delayMs: () => 1,
      sleep,
    },
    initialViewActive: true,
  });
  return { projection, localScene, readCheckpoint, prepare, sleep, listeners };
}

describe('checkpoint LocalScene projection', () => {
  it('projects the retained review when the renderer binds the active page after the page store changes', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'delayed-renderer-review',
    });
    const page = doc.getPage(doc.addPage('Design'))!;
    const localScene = new LocalScene(createStandaloneSceneGraph());
    setCurrentDoc(doc);
    setCurrentLocalScene(localScene);
    useSceneStore.setState({ graph: page.sceneGraph });
    useActivePageStore.setState({ activePageId: page.id });
    const target = createCurrentLocalSceneProjectionTarget();
    const request = publication('checkpoint-delayed-renderer', 1);
    const value = prepared(request);
    const projection = createCheckpointProjection({
      gateway: {
        readCheckpoint: async () => fakeArtifact(request.checkpointId),
      },
      artifactPreparer: {
        prepare: async () => ({
          ...value,
          manifest: { ...value.manifest, logicalPageId: page.id },
        }),
      },
      getTarget: target.getTarget,
      subscribeTarget: target.subscribeTarget,
      initialViewActive: true,
      requirePageIdentity: true,
    });
    try {
      await projection.publishCheckpoint(request, new AbortController().signal);
      expect(projection.getSnapshot().viewProjected).toBe(false);
      // RenderCoreGraphBinding catches up on its next frame, without another
      // store update or another checkpoint event from the server.
      localScene.rebind(page.sceneGraph);
      expect(projection.getSnapshot().viewProjected).toBe(true);
      expect(localScene.getEffectiveNode('root-1')?.name).toBe(
        'checkpoint-delayed-renderer',
      );
    } finally {
      projection.dispose();
      setCurrentLocalScene(null);
      setCurrentDoc(null);
      useSceneStore.setState({ graph: null });
      useActivePageStore.setState({ activePageId: null });
      await doc.destroy();
    }
  });

  it('exposes only the bound document and requires the checkpoint page for native presentation', () => {
    const localScene = new LocalScene(createStandaloneSceneGraph());
    let target = {
      localScene,
      documentId: 'document-a',
      logicalPageId: 'page-a',
    };
    const source = createDocumentCheckpointProjectionTarget(
      { getTarget: () => target, subscribeTarget: () => () => {} },
      'document-a',
    );
    expect(source.getTarget()).toBe(target);
    target = { ...target, documentId: 'document-b' };
    expect(source.getTarget()).toBeNull();
  });
  it('retains checkpoints off-scene until their exact page is open and never reacquires released views', async () => {
    let page = 'page-b';
    const request = publication('checkpoint-1', 1);
    const value = prepared(request);
    const { projection, localScene, listeners } = setup({
      currentPage: () => page,
      requirePageIdentity: true,
      prepare: async () => ({
        ...value,
        manifest: { ...value.manifest, logicalPageId: 'page-a' },
      }),
    });
    await projection.publishCheckpoint(request, new AbortController().signal);
    expect(projection.getSnapshot().lastGoodCheckpoint?.checkpointId).toBe(
      'checkpoint-1',
    );
    expect(localScene.getEffectiveNode('root-1')).toBeUndefined();
    page = 'page-a';
    listeners.forEach((fn) => fn());
    expect(localScene.getEffectiveNode('root-1')?.name).toBe('checkpoint-1');
    page = 'page-b';
    listeners.forEach((fn) => fn());
    expect(localScene.getEffectiveNode('root-1')).toBeUndefined();
    projection.releaseViews();
    page = 'page-a';
    listeners.forEach((fn) => fn());
    expect(localScene.getEffectiveNode('root-1')).toBeUndefined();
  });

  it('publishes one owner batch without changing WorkspaceDoc state', async () => {
    const { projection, localScene } = setup();
    const document = new Y.Doc();
    document.getMap('canonical').set('value', 'unchanged');
    const before = Y.encodeStateVector(document);
    const changes: string[] = [];
    localScene.subscribe((change) => changes.push(change.kind));

    await projection.publishCheckpoint(
      publication('checkpoint-1', 1),
      new AbortController().signal,
    );

    expect(changes).toEqual(['batch']);
    expect(localScene.getEffectiveNode('root-1')?.name).toBe('checkpoint-1');
    expect(localScene.getEffectiveParent('child-1')).toBe('root-1');
    expect(Y.encodeStateVector(document)).toEqual(before);
    expect(projection.getSnapshot().lastGoodCheckpoint?.checkpointId).toBe(
      'checkpoint-1',
    );
  });

  it('keeps the last-good owner visible and blocks the replay cursor when a newer artifact fails', async () => {
    const prepare = vi.fn(
      async (
        _artifact: unknown,
        expectations: CheckpointArtifactExpectationsV2,
      ) => {
        if (expectations.checkpointId === 'checkpoint-2') {
          throw new Error('resource incomplete');
        }
        return prepared(publication('checkpoint-1', 1));
      },
    );
    const { projection, localScene } = setup({ prepare });
    await projection.publishCheckpoint(
      publication('checkpoint-1', 1),
      new AbortController().signal,
    );

    await expect(
      projection.publishCheckpoint(
        publication('checkpoint-2', 2),
        new AbortController().signal,
      ),
    ).rejects.toBeInstanceOf(CheckpointProjectionError);

    expect(localScene.getEffectiveNode('root-1')?.name).toBe('checkpoint-1');
    expect(localScene.getEffectiveNode('root-2')).toBeUndefined();
    expect(projection.getSnapshot()).toMatchObject({
      lastGoodCheckpoint: { checkpointId: 'checkpoint-1' },
      blockedCheckpoint: { checkpointId: 'checkpoint-2', sequence: 2 },
    });
  });

  it('retries the exact immutable checkpoint and completes before its caller can ACK', async () => {
    let reads = 0;
    const { projection, readCheckpoint, sleep } = setup({
      maxAttempts: 2,
      readCheckpoint: async ({ checkpointId }) => {
        reads += 1;
        if (reads === 1) throw new Error('transient fetch failure');
        return fakeArtifact(checkpointId);
      },
    });
    const requested = publication('checkpoint-1', 1);

    await expect(
      projection.publishCheckpoint(requested, new AbortController().signal),
    ).resolves.toMatchObject({ kind: 'APPLIED' });

    expect(readCheckpoint).toHaveBeenCalledTimes(2);
    expect(readCheckpoint.mock.calls[0]![0]).toEqual(
      readCheckpoint.mock.calls[1]![0],
    );
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(projection.getSnapshot().blockedCheckpoint).toBeNull();
  });

  it('retains prepared last-good data across view release and reprojects without refetching', async () => {
    const { projection, localScene, readCheckpoint, prepare } = setup();
    const cursor = publication('checkpoint-1', 1);
    await projection.publishCheckpoint(cursor, new AbortController().signal);
    projection.releaseViews();
    expect(localScene.getEffectiveNode('root-1')).toBeUndefined();

    await projection.reprojectLastGood(cursor, new AbortController().signal);

    expect(localScene.getEffectiveNode('root-1')?.name).toBe('checkpoint-1');
    expect(readCheckpoint).toHaveBeenCalledTimes(1);
    expect(prepare).toHaveBeenCalledTimes(1);
  });

  it('finishes off-scene preparation after the last view is released and reprojects it on acquisition', async () => {
    let releasePreparation!: () => void;
    const preparationBlocked = new Promise<void>((resolve) => {
      releasePreparation = resolve;
    });
    const prepare = vi.fn(
      async (
        _artifact: unknown,
        expectations: CheckpointArtifactExpectationsV2,
      ) => {
        await preparationBlocked;
        return prepared(publication(expectations.checkpointId, 1));
      },
    );
    const { projection, localScene } = setup({ prepare });
    const cursor = publication('checkpoint-1', 1);
    const pending = projection.publishCheckpoint(
      cursor,
      new AbortController().signal,
    );
    projection.releaseViews();
    releasePreparation();

    await expect(pending).resolves.toMatchObject({ kind: 'APPLIED' });
    expect(localScene.isEmpty()).toBe(true);
    expect(projection.getSnapshot().lastGoodCheckpoint?.checkpointId).toBe(
      'checkpoint-1',
    );

    await projection.reprojectLastGood(cursor, new AbortController().signal);
    expect(localScene.getEffectiveNode('root-1')).toBeDefined();
  });

  it('coalesces superseded complete checkpoints without splicing their ghosts', async () => {
    let releaseFirst!: () => void;
    const firstReady = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const disposedFirst = vi.fn();
    const prepare = vi.fn(
      async (
        _artifact: unknown,
        expectations: CheckpointArtifactExpectationsV2,
      ) => {
        const sequence = expectations.checkpointId === 'checkpoint-1' ? 1 : 2;
        if (sequence === 1) await firstReady;
        return prepared(
          publication(expectations.checkpointId, sequence),
          sequence === 1 ? disposedFirst : vi.fn(),
        );
      },
    );
    const { projection, localScene } = setup({ prepare });
    const first = projection.publishCheckpoint(
      publication('checkpoint-1', 1),
      new AbortController().signal,
    );
    const second = projection.publishCheckpoint(
      publication('checkpoint-2', 2),
      new AbortController().signal,
    );
    await expect(second).resolves.toMatchObject({
      kind: 'APPLIED',
      checkpointId: 'checkpoint-2',
    });
    releaseFirst();
    await expect(first).resolves.toMatchObject({ kind: 'SUPERSEDED' });

    expect(localScene.getEffectiveNode('root-2')).toBeDefined();
    expect(localScene.getEffectiveNode('root-1')).toBeUndefined();
    expect(disposedFirst).toHaveBeenCalledTimes(1);
  });

  it('does not discard an older complete checkpoint merely because a newer preparation fails', async () => {
    let releaseFirst!: () => void;
    const firstReady = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const prepare = vi.fn(
      async (
        _artifact: unknown,
        expectations: CheckpointArtifactExpectationsV2,
      ) => {
        if (expectations.checkpointId === 'checkpoint-2') {
          throw new Error('newer checkpoint incomplete');
        }
        await firstReady;
        return prepared(publication('checkpoint-1', 1));
      },
    );
    const { projection, localScene } = setup({ prepare });
    const first = projection.publishCheckpoint(
      publication('checkpoint-1', 1),
      new AbortController().signal,
    );
    const second = projection.publishCheckpoint(
      publication('checkpoint-2', 2),
      new AbortController().signal,
    );
    await expect(second).rejects.toBeInstanceOf(CheckpointProjectionError);
    releaseFirst();

    await expect(first).resolves.toMatchObject({ kind: 'APPLIED' });
    expect(localScene.getEffectiveNode('root-1')).toBeDefined();
    expect(projection.getSnapshot()).toMatchObject({
      lastGoodCheckpoint: { checkpointId: 'checkpoint-1' },
      blockedCheckpoint: { checkpointId: 'checkpoint-2' },
    });
  });

  it('implements the run projection lifecycle and keeps non-checkpoint/presence work outside scene mutation', async () => {
    const { projection, readCheckpoint, localScene } = setup();
    const initial = createDesignRunViewState(snapshot());
    const status = statusEvent(1);
    await projection.applyReplayableEvent(
      status,
      reduceDesignRunEvent(initial, status),
      new AbortController().signal,
    );
    expect(readCheckpoint).not.toHaveBeenCalled();
    expect(localScene.isEmpty()).toBe(true);

    const event = checkpointEvent(1) as ReplayableRunEventV1;
    await projection.applyReplayableEvent(
      event,
      reduceDesignRunEvent(initial, event),
      new AbortController().signal,
    );
    expect(readCheckpoint).toHaveBeenCalledTimes(1);
    expect(projection.getSnapshot().lastGoodCheckpoint?.checkpointId).toBe(
      'checkpoint-1',
    );
  });

  it('blocks ACK-side completion for a durable checkpoint event without hash-preimage branch identity', async () => {
    const { projection, readCheckpoint } = setup();
    const event: ReplayableRunEventV1 = {
      ...checkpointEvent(1),
      branchId: null,
    };

    await expect(
      projection.applyReplayableEvent(
        event,
        createDesignRunViewState(snapshot()),
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code: 'UNVERIFIABLE_CHECKPOINT_IDENTITY' });
    expect(readCheckpoint).not.toHaveBeenCalled();
  });

  it('projects an unseen remount snapshot through its exact branch and artifact identity before completing reconciliation', async () => {
    const { projection, readCheckpoint, prepare, localScene } = setup();
    const checkpoint = publication('checkpoint-2', 2);

    await projection.reconcileSnapshot(
      snapshot({
        snapshotSequence: 2,
        durableEventHeadSequence: 2,
        lastCheckpointSequence: 2,
        fences: checkpoint.fences,
        activeCheckpoint: {
          checkpointId: checkpoint.checkpointId,
          checkpointHash: checkpoint.checkpointHash,
          candidateId: checkpoint.candidateId,
          candidateHash: checkpoint.candidateHash,
          branchId: checkpoint.branchId,
          artifactId: checkpoint.artifactId,
          placementHash: digest('a'),
          rendererCapabilityId: 'native-scene-v4',
        },
      }),
      new AbortController().signal,
    );

    expect(readCheckpoint).toHaveBeenCalledWith(
      {
        schemaVersion: 1,
        runId: 'run-1',
        checkpointId: 'checkpoint-2',
        checkpointHash: checkpoint.checkpointHash,
      },
      expect.any(AbortSignal),
    );
    expect(prepare).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        branchId: 'branch-1',
        artifactId: 'artifact-2',
      }),
      expect.any(AbortSignal),
    );
    expect(localScene.getEffectiveNode('root-2')?.name).toBe('checkpoint-2');
  });

  it('reconciles retained delivery after view release without reacquiring the canvas', async () => {
    const { projection, localScene, readCheckpoint } = setup();
    const retained = publication('checkpoint-1', 1);
    const signal = new AbortController().signal;
    await projection.publishCheckpoint(retained, signal);
    projection.releaseViews();
    await projection.reconcileSnapshot(
      snapshot({
        snapshotSequence: 1,
        durableEventHeadSequence: 1,
        lastCheckpointSequence: 1,
        fences: retained.fences,
        activeCheckpoint: {
          ...retained,
          placementHash: digest('a'),
          rendererCapabilityId: 'native-scene-v4',
        },
      }),
      signal,
    );
    expect(localScene.getEffectiveNode('root-1')).toBeUndefined();
    expect(readCheckpoint).toHaveBeenCalledOnce();
    await projection.reprojectLastGood(
      {
        checkpointId: retained.checkpointId,
        checkpointHash: retained.checkpointHash,
        sequence: 1,
      },
      signal,
    );
    expect(localScene.getEffectiveNode('root-1')?.name).toBe('checkpoint-1');
  });

  it('does not reuse retained last-good data for a snapshot with a different exact artifact identity', async () => {
    const { projection, readCheckpoint } = setup();
    const retained = publication('checkpoint-1', 1);
    await projection.publishCheckpoint(retained, new AbortController().signal);
    projection.releaseViews();

    await projection.reconcileSnapshot(
      snapshot({
        snapshotSequence: 1,
        durableEventHeadSequence: 1,
        lastCheckpointSequence: 1,
        fences: retained.fences,
        activeCheckpoint: {
          checkpointId: retained.checkpointId,
          checkpointHash: retained.checkpointHash,
          candidateId: retained.candidateId,
          candidateHash: retained.candidateHash,
          branchId: retained.branchId,
          artifactId: 'artifact-remounted',
          placementHash: digest('a'),
          rendererCapabilityId: 'native-scene-v4',
        },
      }),
      new AbortController().signal,
    );

    expect(readCheckpoint).toHaveBeenCalledTimes(2);
    expect(projection.getSnapshot().lastGoodCheckpoint).toMatchObject({
      artifactId: 'artifact-remounted',
      branchId: 'branch-1',
    });
  });
});
