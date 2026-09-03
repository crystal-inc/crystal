import { createTestNode as createNode } from '@repo/engine/testing';
import { encodeNativeSceneSnapshot } from '@repo/engine/serialization';
import { describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '../../../src/testing';
import type { WorkspacePage } from '../../../src/doc/WorkspacePage';
import {
  applyCandidateOperations,
  createCandidateImmutableResourceContext,
  type ApplyCandidateOperationsInput,
  type CandidateImmutableResourceContext,
} from '../../../src/operations/candidate/applyCandidateOperations';
import {
  hashCandidateSourceMapProjection,
  snapshotCandidateSourceMap,
} from '../../../src/operations/candidate/candidateSourceMap';
import { CandidateAuthorityError } from '../../../src/operations/candidate/candidateAuthority';
import {
  candidateNode,
  EMPTY_CONTEXT,
  EMPTY_RESOURCE_BUNDLE,
} from './_fixtures';

const EMPTY_SOURCE_MAP_HASH = hashCandidateSourceMapProjection(
  snapshotCandidateSourceMap(new Map()),
);

/**
 * Seed a project node into the TARGET page and freeze it into the immutable
 * context. The context's snapshot is re-encoded against this same page during
 * validation, so the node has to live here — a snapshot taken from a different
 * document would be rejected as a missing root long before authority runs.
 */
function freezeNodeInto(
  page: WorkspacePage,
  frozenId: string,
): CandidateImmutableResourceContext {
  const node = createNode('frame');
  node.id = frozenId;
  page.sceneGraph.addNode(node, null);
  return createCandidateImmutableResourceContext({
    snapshot: encodeNativeSceneSnapshot(page.sceneGraph, [frozenId]),
    resources: EMPTY_RESOURCE_BUNDLE,
  });
}

/**
 * Seed a frozen componentSet + its default variant into the TARGET page and
 * freeze both into the immutable context, so a `createInstance` naming the set
 * is fully authorized on the RESOURCE side. Anything that then refuses such a
 * batch is refusing it on authority grounds alone.
 */
function freezeComponentSetInto(
  page: WorkspacePage,
  setId: string,
  variantId: string,
): CandidateImmutableResourceContext {
  const set = createNode('frame');
  set.id = setId;
  set.components.componentSet = {
    defaultVariantId: variantId,
    variantAxes: [],
  };
  const variant = createNode('frame');
  variant.id = variantId;
  variant.parentId = setId;
  variant.components.componentVariant = { coordinates: {} };
  page.sceneGraph.addNode(set, null);
  page.sceneGraph.addNode(variant, setId);
  return createCandidateImmutableResourceContext({
    snapshot: encodeNativeSceneSnapshot(page.sceneGraph, [setId]),
    resources: EMPTY_RESOURCE_BUNDLE,
  });
}

describe('applyCandidateOperations authority', () => {
  it('defaults to candidate-create when no authority is supplied', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: `authority-default-${crypto.randomUUID()}`,
    });
    try {
      const page = workspace.getPages()[0]!;
      const result = await applyCandidateOperations({
        workspace,
        page,
        resources: freezeNodeInto(page, 'project-root'),
        operations: [{ kind: 'insertNode', node: candidateNode('fresh') }],
      });

      expect(result.ok).toBe(true);
      expect(page.sceneGraph.getNode('fresh')).toBeDefined();
    } finally {
      await workspace.destroy();
    }
  });

  it('refuses a create batch that mutates a frozen project node', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: `authority-create-${crypto.randomUUID()}`,
    });
    try {
      const page = workspace.getPages()[0]!;
      const result = await applyCandidateOperations({
        workspace,
        page,
        resources: freezeNodeInto(page, 'project-root'),
        authority: { mode: 'candidate-create' },
        operations: [
          {
            kind: 'updateComponent',
            nodeId: 'project-root',
            patch: {
              component: 'transform',
              value: { x: 10, y: 0, width: 1, height: 1, rotation: 0 },
            },
          },
        ],
      });

      expect(result).toMatchObject({
        ok: false,
        diagnostics: [{ code: 'authority-violation', operationIndex: 0 }],
      });
      expect(result.diagnostics[0]!.message).toContain(
        'Operation target "project-root" is a protected node',
      );
    } finally {
      await workspace.destroy();
    }
  });

  it('refuses a patch whose mutable set names a frozen project node', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: `authority-patch-frozen-${crypto.randomUUID()}`,
    });
    try {
      const page = workspace.getPages()[0]!;
      const result = await applyCandidateOperations({
        workspace,
        page,
        resources: freezeNodeInto(page, 'project-root'),
        authority: {
          mode: 'candidate-patch',
          parentSourceMapHash: EMPTY_SOURCE_MAP_HASH,
          mutableBaseNodeIds: ['project-root'],
          protectedProjectNodeIds: [],
          preconditions: [],
        },
        operations: [{ kind: 'insertNode', node: candidateNode('fresh') }],
      });

      expect(result).toMatchObject({
        ok: false,
        diagnostics: [{ code: 'authority-violation', operationIndex: null }],
      });
      expect(result.diagnostics[0]!.message).toContain(
        'Mutable base node "project-root" belongs to the frozen source project',
      );
      expect(page.sceneGraph.getNode('fresh')).toBeUndefined();
    } finally {
      await workspace.destroy();
    }
  });

  it('rejects an unparsable authority object before touching the batch', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: `authority-parse-${crypto.randomUUID()}`,
    });
    try {
      const page = workspace.getPages()[0]!;
      const result = await applyCandidateOperations({
        workspace,
        page,
        resources: freezeNodeInto(page, 'project-root'),
        authority: { mode: 'candidate-future' },
        operations: [{ kind: 'insertNode', node: candidateNode('fresh') }],
      });

      expect(result).toMatchObject({
        ok: false,
        diagnostics: [{ code: 'authority-violation', operationIndex: null }],
      });
      expect(result.diagnostics[0]!.message).toContain(
        'Unknown authority mode "candidate-future"',
      );
      expect(page.sceneGraph.getNode('fresh')).toBeUndefined();
    } finally {
      await workspace.destroy();
    }
  });

  it('re-reads and re-checks authority in the commit pass, not only before the dry run', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: `authority-recheck-${crypto.randomUUID()}`,
    });
    try {
      const page = workspace.getPages()[0]!;
      // Authority's own inputs (the batch envelopes and the frozen snapshot id
      // set) are identical across both passes, so "it ran twice" cannot be
      // observed from the RESULT. Count the reads of the untrusted `authority`
      // field instead: the parse is the first thing the check does, so one read
      // per `validateBatch` call is exactly the signal. A check hoisted into
      // `applyCandidateOperations`'s body reads it once.
      let authorityReads = 0;
      let sawSecondPass = false;
      const input: ApplyCandidateOperationsInput = {
        workspace,
        page,
        resources: EMPTY_CONTEXT,
        operations: [{ kind: 'insertNode', node: candidateNode('fresh') }],
        get authority() {
          authorityReads += 1;
          return { mode: 'candidate-create' as const };
        },
      };

      const result = await applyCandidateOperations(input, {
        beforeTargetCommit: () => {
          sawSecondPass = true;
          expect(authorityReads).toBe(1);
        },
      });

      expect(sawSecondPass).toBe(true);
      expect(result.ok).toBe(true);
      expect(authorityReads).toBe(2);
    } finally {
      await workspace.destroy();
    }
  });

  it('runs the public application authorizer after fresh validation and before every write', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: `authority-before-execute-${crypto.randomUUID()}`,
    });
    try {
      const page = workspace.getPages()[0]!;
      let authorityReads = 0;
      const order: string[] = [];
      const input: ApplyCandidateOperationsInput = {
        workspace,
        page,
        resources: EMPTY_CONTEXT,
        operations: [
          { kind: 'insertNode', node: candidateNode('must-not-land') },
        ],
        get authority() {
          authorityReads += 1;
          return { mode: 'candidate-create' as const };
        },
      };
      const beforeUndo = workspace.undo.undoStackLength;

      const result = await applyCandidateOperations(
        input,
        {
          afterDryRunOperationApplied() {
            order.push('dry-run-applied');
          },
          beforeTargetCommit() {
            expect(authorityReads).toBe(1);
            order.push('dry-run-complete');
          },
        },
        {
          beforeExecute() {
            expect(authorityReads).toBe(2);
            expect(page.sceneGraph.getNode('must-not-land')).toBeUndefined();
            order.push('fresh-validation-complete');
            throw new CandidateAuthorityError(
              null,
              'Candidate application authority was revoked',
            );
          },
        },
      );

      expect(result).toMatchObject({
        ok: false,
        diagnostics: [{ code: 'authority-violation', operationIndex: null }],
      });
      expect(order).toEqual([
        'dry-run-applied',
        'dry-run-complete',
        'fresh-validation-complete',
      ]);
      expect(page.sceneGraph.getNode('must-not-land')).toBeUndefined();
      expect(workspace.undo.undoStackLength).toBe(beforeUndo);
    } finally {
      await workspace.destroy();
    }
  });

  it('reports a violation raised only by the commit pass as authority-violation', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: `authority-commit-pass-${crypto.randomUUID()}`,
    });
    try {
      const page = workspace.getPages()[0]!;
      const parent = createNode('frame');
      parent.id = 'base-parent';
      page.sceneGraph.addNode(parent, null);
      const elsewhere = createNode('frame');
      elsewhere.id = 'elsewhere';
      page.sceneGraph.addNode(elsewhere, null);
      const child = createNode('rect');
      child.id = 'base-child';
      page.sceneGraph.addNode(child, 'base-parent');

      // Preconditions read the LIVE graph, so they are the one authority input
      // that can differ between the two validation passes. Holding at the dry
      // run and breaking before the commit is exactly the stale-plan window the
      // second pass exists to close.
      const result = await applyCandidateOperations(
        {
          workspace,
          page,
          resources: EMPTY_CONTEXT,
          authority: {
            mode: 'candidate-patch',
            parentSourceMapHash: EMPTY_SOURCE_MAP_HASH,
            mutableBaseNodeIds: ['base-parent'],
            protectedProjectNodeIds: [],
            preconditions: [
              {
                kind: 'parent',
                nodeId: 'base-child',
                expectedParentId: 'base-parent',
              },
            ],
          },
          operations: [],
        },
        {
          beforeTargetCommit: () => {
            page.sceneGraph.moveNode('base-child', 'elsewhere');
          },
        },
      );

      expect(result).toMatchObject({
        ok: false,
        diagnostics: [{ code: 'authority-violation', operationIndex: null }],
      });
      expect(result.diagnostics[0]!.message).toContain(
        'no longer parented to "base-parent"',
      );
    } finally {
      await workspace.destroy();
    }
  });

  it('feeds input.parentSourceMap to source-map preconditions', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: `authority-source-map-${crypto.randomUUID()}`,
    });
    try {
      const page = workspace.getPages()[0]!;
      const parentSourceMap = new Map([['source-a', ['native-1', 'native-2']]]);
      const authority = {
        mode: 'candidate-patch',
        parentSourceMapHash: hashCandidateSourceMapProjection(
          snapshotCandidateSourceMap(parentSourceMap),
        ),
        mutableBaseNodeIds: [],
        protectedProjectNodeIds: [],
        preconditions: [
          {
            kind: 'source-map',
            sourceNodeId: 'source-a',
            // Deliberately a different order from the map below: the
            // precondition is set equality, not list equality.
            expectedNativeNodeIds: ['native-2', 'native-1'],
          },
        ],
      };

      // Supplied map satisfies the precondition, so the batch is admitted. This
      // is the only path that proves the map is actually PLUMBED THROUGH — with
      // the argument dropped, `assertPatchPreconditions` sees an empty map and
      // the precondition fails as "no entry for …".
      const satisfied = await applyCandidateOperations({
        workspace,
        page,
        resources: EMPTY_CONTEXT,
        authority,
        operations: [],
        parentSourceMap,
      });
      expect(satisfied.ok).toBe(true);

      // Same authority, no map: the precondition can no longer be satisfied.
      // Pins that the assertion above is about the map's CONTENT, not about
      // source-map preconditions being vacuously true.
      const unsatisfied = await applyCandidateOperations({
        workspace,
        page,
        resources: EMPTY_CONTEXT,
        authority,
        operations: [],
      });
      expect(unsatisfied).toMatchObject({
        ok: false,
        diagnostics: [{ code: 'authority-violation', operationIndex: null }],
      });
      expect(unsatisfied.diagnostics[0]!.message).toContain(
        'parent source-map identity does not match',
      );
    } finally {
      await workspace.destroy();
    }
  });

  it('refuses a parent source-map whose canonical identity changed', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: `authority-source-map-hash-${crypto.randomUUID()}`,
    });
    try {
      const expectedMap = new Map([['source-a', ['native-1']]]);
      const changedMap = new Map([['source-a', ['native-2']]]);

      const result = await applyCandidateOperations({
        workspace,
        page: workspace.getPages()[0]!,
        resources: EMPTY_CONTEXT,
        authority: {
          mode: 'candidate-patch',
          parentSourceMapHash: hashCandidateSourceMapProjection(
            snapshotCandidateSourceMap(expectedMap),
          ),
          mutableBaseNodeIds: [],
          protectedProjectNodeIds: [],
          preconditions: [],
        },
        operations: [],
        parentSourceMap: changedMap,
      });

      expect(result).toMatchObject({
        ok: false,
        diagnostics: [{ code: 'authority-violation', operationIndex: null }],
      });
      expect(result.diagnostics[0]!.message).toContain(
        'parent source-map identity does not match',
      );
    } finally {
      await workspace.destroy();
    }
  });

  it('snapshots the caller-owned source map again in the commit pass', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: `authority-source-map-race-${crypto.randomUUID()}`,
    });
    try {
      const page = workspace.getPages()[0]!;
      const parent = createNode('frame');
      parent.id = 'base-parent';
      page.sceneGraph.addNode(parent, null);
      const parentSourceMap = new Map<string, string[]>([
        ['source-a', ['base-parent']],
      ]);
      let targetOperations = 0;

      const result = await applyCandidateOperations(
        {
          workspace,
          page,
          resources: EMPTY_CONTEXT,
          authority: {
            mode: 'candidate-patch',
            parentSourceMapHash: hashCandidateSourceMapProjection(
              snapshotCandidateSourceMap(parentSourceMap),
            ),
            mutableBaseNodeIds: ['base-parent'],
            protectedProjectNodeIds: [],
            preconditions: [
              {
                kind: 'source-map',
                sourceNodeId: 'source-a',
                expectedNativeNodeIds: ['base-parent'],
              },
            ],
          },
          operations: [
            {
              kind: 'insertNode',
              node: candidateNode('child', 'rect', 'base-parent'),
            },
          ],
          parentSourceMap,
        },
        {
          beforeTargetCommit: () => {
            // The named precondition still holds. Only the identity check over
            // the WHOLE consumed map can catch this unrelated-entry mutation.
            parentSourceMap.set('source-b', ['changed-native']);
          },
          afterTargetOperationApplied: () => {
            targetOperations += 1;
          },
        },
      );

      expect(result).toMatchObject({
        ok: false,
        diagnostics: [{ code: 'authority-violation', operationIndex: null }],
      });
      expect(targetOperations).toBe(0);
      expect(page.sceneGraph.getNode('child')).toBeUndefined();
    } finally {
      await workspace.destroy();
    }
  });

  it('keeps reference-checking later entries after an unusable declared node id', async () => {
    // Regression: `assertCandidateReferenceOrder` used to `return` on a null
    // declared id, skipping validation of everything after it. The batch failed
    // anyway via body parsing, so the hole was invisible — but the check must
    // stand on its own. With the fix, the LATER entry's duplicate-id is what
    // surfaces; without it, the body parse's `operations[0]` message does.
    const workspace = await WorkspaceTesting.open({
      workspaceId: `ref-order-declares-${crypto.randomUUID()}`,
    });
    try {
      const page = workspace.getPages()[0]!;
      const existing = createNode('rect');
      existing.id = 'already-here';
      page.sceneGraph.addNode(existing, null);

      const result = await applyCandidateOperations({
        workspace,
        page,
        resources: EMPTY_CONTEXT,
        operations: [
          { kind: 'insertNode', node: { ...candidateNode('ok'), id: 42 } },
          { kind: 'insertNode', node: candidateNode('already-here') },
        ],
      });

      expect(result).toMatchObject({
        ok: false,
        diagnostics: [{ code: 'duplicate-id', operationIndex: 1 }],
      });
    } finally {
      await workspace.destroy();
    }
  });

  it('keeps reference-checking later entries after an unusable target node id', async () => {
    // Same regression on the mutation-target branch.
    const workspace = await WorkspaceTesting.open({
      workspaceId: `ref-order-target-${crypto.randomUUID()}`,
    });
    try {
      const page = workspace.getPages()[0]!;
      const existing = createNode('rect');
      existing.id = 'already-here';
      page.sceneGraph.addNode(existing, null);

      const result = await applyCandidateOperations({
        workspace,
        page,
        resources: EMPTY_CONTEXT,
        operations: [
          {
            kind: 'updateComponent',
            nodeId: 42,
            patch: {
              component: 'transform',
              value: { x: 1, y: 0, width: 1, height: 1, rotation: 0 },
            },
          },
          { kind: 'insertNode', node: candidateNode('already-here') },
        ],
      });

      expect(result).toMatchObject({
        ok: false,
        diagnostics: [{ code: 'duplicate-id', operationIndex: 1 }],
      });
    } finally {
      await workspace.destroy();
    }
  });

  it('lets a patch batch reference a mutable base node it did not declare', async () => {
    // Without the mutable set, `assertCandidateReferenceOrder` rejects entry 0
    // outright. With it, entry 0 is resolvable and the batch survives far enough
    // for entry 1's body parse to be the thing that fails.
    const workspace = await WorkspaceTesting.open({
      workspaceId: `authority-patch-mutable-${crypto.randomUUID()}`,
    });
    try {
      const page = workspace.getPages()[0]!;
      const result = await applyCandidateOperations({
        workspace,
        page,
        resources: EMPTY_CONTEXT,
        authority: {
          mode: 'candidate-patch',
          parentSourceMapHash: EMPTY_SOURCE_MAP_HASH,
          mutableBaseNodeIds: ['base-node'],
          protectedProjectNodeIds: [],
          preconditions: [],
        },
        operations: [
          {
            kind: 'updateComponent',
            nodeId: 'base-node',
            patch: {
              component: 'transform',
              value: { x: 1, y: 0, width: 1, height: 1, rotation: 0 },
            },
          },
          {
            kind: 'applyTextMark',
            nodeId: 'base-node',
            range: { paragraphId: 'p-1', from: 0, to: 0 },
            mark: { type: 'fontSize', value: 'big' },
          },
        ],
      });

      expect(result.ok).toBe(false);
      expect(result.diagnostics[0]!.code).toBe('invalid-operation');
      expect(result.diagnostics[0]!.message).toMatch(/operations\[1\]/);
    } finally {
      await workspace.destroy();
    }
  });

  it('refuses createInstance under candidate-patch, which can only create a root', async () => {
    // §20.3 — every patch operation must target the mutable region or create a
    // child inside it. `createInstance` is `{ nodeId, componentId }`: it has no
    // parent field to read and the executor roots the node it builds, so unlike
    // `insertNode` it cannot be judged by its parent slot and is refused
    // outright. Without the guard this batch SUCCEEDS and commits a new root.
    const workspace = await WorkspaceTesting.open({
      workspaceId: `authority-patch-instance-${crypto.randomUUID()}`,
    });
    try {
      const page = workspace.getPages()[0]!;
      const resources = freezeComponentSetInto(
        page,
        'frozen-set',
        'frozen-variant',
      );

      const result = await applyCandidateOperations({
        workspace,
        page,
        resources,
        authority: {
          mode: 'candidate-patch',
          parentSourceMapHash: EMPTY_SOURCE_MAP_HASH,
          mutableBaseNodeIds: [],
          protectedProjectNodeIds: [],
          preconditions: [],
        },
        operations: [
          { kind: 'createInstance', nodeId: 'i1', componentId: 'frozen-set' },
        ],
      });

      expect(result).toMatchObject({
        ok: false,
        diagnostics: [{ code: 'authority-violation', operationIndex: 0 }],
      });
      expect(result.diagnostics[0]!.message).toContain(
        'Operation creates a component instance, which can only be a root node',
      );
      expect(page.sceneGraph.getNode('i1')).toBeUndefined();
      expect(page.sceneGraph.getRootIds()).toEqual(['frozen-set']);
    } finally {
      await workspace.destroy();
    }
  });

  it('still allows createInstance under candidate-create', async () => {
    // The other half of the guard: rooting instances is exactly what a create
    // batch is for. Same fixture and same batch as the patch case above, so the
    // ONLY difference between refusal and success is the authority mode — a
    // guard that forgot its mode key fails here.
    const workspace = await WorkspaceTesting.open({
      workspaceId: `authority-create-instance-${crypto.randomUUID()}`,
    });
    try {
      const page = workspace.getPages()[0]!;
      const resources = freezeComponentSetInto(
        page,
        'frozen-set',
        'frozen-variant',
      );

      const result = await applyCandidateOperations({
        workspace,
        page,
        resources,
        authority: { mode: 'candidate-create' },
        operations: [
          { kind: 'createInstance', nodeId: 'i1', componentId: 'frozen-set' },
        ],
      });

      expect(result.ok).toBe(true);
      expect(page.sceneGraph.getNode('i1')?.components.instance).toMatchObject({
        componentSetId: 'frozen-set',
        variantId: 'frozen-variant',
      });
    } finally {
      await workspace.destroy();
    }
  });

  it('refuses a patch whose parent precondition no longer holds', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: `authority-precondition-${crypto.randomUUID()}`,
    });
    try {
      const page = workspace.getPages()[0]!;
      const parent = createNode('frame');
      parent.id = 'base-parent';
      page.sceneGraph.addNode(parent, null);
      const child = createNode('rect');
      child.id = 'base-child';
      page.sceneGraph.addNode(child, 'base-parent');

      const result = await applyCandidateOperations({
        workspace,
        page,
        resources: EMPTY_CONTEXT,
        authority: {
          mode: 'candidate-patch',
          parentSourceMapHash: EMPTY_SOURCE_MAP_HASH,
          mutableBaseNodeIds: ['base-parent'],
          protectedProjectNodeIds: [],
          preconditions: [
            {
              kind: 'parent',
              nodeId: 'base-child',
              expectedParentId: 'somewhere-else',
            },
          ],
        },
        operations: [
          {
            kind: 'insertNode',
            node: candidateNode('fresh', 'rect', 'base-parent'),
          },
        ],
      });

      expect(result).toMatchObject({
        ok: false,
        diagnostics: [{ code: 'authority-violation', operationIndex: null }],
      });
      expect(result.diagnostics[0]!.message).toContain(
        'no longer parented to "somewhere-else"',
      );
    } finally {
      await workspace.destroy();
    }
  });

  it.each([
    'createTokenSet',
    'setToken',
    'createThemeGroup',
    'addTheme',
    'setActiveTheme',
  ] as const)(
    'rejects patch token authoring kind %s before its body is parsed',
    async (kind) => {
      const workspace = await WorkspaceTesting.open({
        workspaceId: `authority-patch-token-${kind}-${crypto.randomUUID()}`,
      });
      try {
        const result = await applyCandidateOperations({
          workspace,
          page: workspace.getPages()[0]!,
          resources: EMPTY_CONTEXT,
          authority: {
            mode: 'candidate-patch',
            parentSourceMapHash: EMPTY_SOURCE_MAP_HASH,
            mutableBaseNodeIds: [],
            protectedProjectNodeIds: [],
            preconditions: [],
          },
          // Every body is deliberately incomplete. `authority-violation`
          // proves the cheap envelope pass rejected it before body parsing.
          operations: [{ kind }],
        });

        expect(result).toMatchObject({
          ok: false,
          diagnostics: [{ code: 'authority-violation', operationIndex: 0 }],
        });
      } finally {
        await workspace.destroy();
      }
    },
  );
});
