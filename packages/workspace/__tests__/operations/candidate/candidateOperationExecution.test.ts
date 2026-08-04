import {
  encodeNativeSceneSnapshot,
  hashNativeSceneSnapshot,
} from '@repo/engine/serialization';
import { describe, expect, it } from 'vitest';
import * as candidatePublicApi from '../../../src/operations/candidate';
import type { WorkspacePage } from '../../../src/doc/WorkspacePage';
import {
  applyCandidateOperations,
  executePreparedCandidateOperations,
  prepareCandidateOperationExecution,
  type ApplyCandidateOperationsInput,
  type PreparedCandidateOperationExecution,
} from '../../../src/operations/candidate/applyCandidateOperations';
import { WorkspaceActionRunner } from '../../../src/mutations';
import { WorkspaceTesting } from '../../../src/testing';
import { candidateNode, EMPTY_CONTEXT } from './_fixtures';

function snapshotHash(page: WorkspacePage): string {
  return hashNativeSceneSnapshot(
    encodeNativeSceneSnapshot(page.sceneGraph, page.sceneGraph.getRootIds()),
  );
}

describe('candidate operation execution internals', () => {
  it('shares dry-run, execution, and result mapping with the public executor', async () => {
    const publicWorkspace = await WorkspaceTesting.open({
      workspaceId: 'candidate-shared-public',
    });
    const internalWorkspace = await WorkspaceTesting.open({
      workspaceId: 'candidate-shared-internal',
    });
    try {
      const publicPage = publicWorkspace.getPages()[0]!;
      const internalPage = internalWorkspace.getPages()[0]!;
      const operations = [
        { kind: 'insertNode', node: candidateNode('root', 'frame') },
        { kind: 'insertNode', node: candidateNode('child', 'rect', 'root') },
      ] as const;
      const publicRunner = new WorkspaceActionRunner(publicWorkspace);
      let publicCommittedValue: unknown = Symbol('not committed');
      publicRunner.subscribeCommitted(({ value }) => {
        publicCommittedValue = value;
      });
      const publicResult = await applyCandidateOperations({
        workspace: publicWorkspace,
        page: publicPage,
        resources: EMPTY_CONTEXT,
        operations,
        runner: publicRunner,
      });
      let dryRunWorkspace:
        | Awaited<ReturnType<typeof WorkspaceTesting.open>>
        | undefined;
      const prepared = await prepareCandidateOperationExecution(
        {
          workspace: internalWorkspace,
          page: internalPage,
          resources: EMPTY_CONTEXT,
          operations,
        },
        {
          onDryRunWorkspaceCreated(workspace) {
            dryRunWorkspace = workspace;
          },
          afterDryRunOperationApplied(operationIndex) {
            if (operationIndex === 1) {
              expect(dryRunWorkspace?.getPages()[0]?.sceneGraph.getChildIds('root')).toEqual([
                'child',
              ]);
            }
          },
        },
      );

      expect(dryRunWorkspace).toBeDefined();
      expect(dryRunWorkspace).not.toBe(internalWorkspace);
      expect(internalPage.sceneGraph.getNode('root')).toBeUndefined();
      const commit = await new WorkspaceActionRunner(internalWorkspace).run(
        'Apply candidate',
        () => executePreparedCandidateOperations(prepared),
      );

      expect(commit.ok).toBe(true);
      if (!commit.ok) throw new Error(commit.error.message);
      expect(commit.value).toEqual(publicResult);
      expect(publicCommittedValue).toBeUndefined();
      expect(snapshotHash(internalPage)).toBe(snapshotHash(publicPage));
      expect(internalWorkspace.undo.peekUndoLabel()).toBe('Apply candidate');
    } finally {
      await publicWorkspace.destroy();
      await internalWorkspace.destroy();
    }
  });

  it('revalidates the live target and authority instead of trusting the dry-run plan', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: 'candidate-shared-revalidation',
    });
    try {
      const page = workspace.getPages()[0]!;
      await expect(
        prepareCandidateOperationExecution({
          workspace,
          page,
          resources: EMPTY_CONTEXT,
          operations: [{ kind: 'insertNode', node: candidateNode('invalid-authority') }],
          authority: { mode: 'unknown' },
        }),
      ).rejects.toThrow(/unknown authority mode/i);

      const input: ApplyCandidateOperationsInput = {
        workspace,
        page,
        resources: EMPTY_CONTEXT,
        operations: [{ kind: 'insertNode', node: candidateNode('must-not-land') }],
      };
      const prepared = await prepareCandidateOperationExecution(input);
      workspace.removePage(page.id);
      const beforeUndo = workspace.undo.undoStackLength;

      const commit = await new WorkspaceActionRunner(workspace).run(
        'Apply candidate',
        () => executePreparedCandidateOperations(prepared),
      );

      expect(commit).toMatchObject({ ok: false, error: { rolledBack: true } });
      expect(page.sceneGraph.getNode('must-not-land')).toBeUndefined();
      expect(workspace.getPage(page.id)).toBeUndefined();
      expect(workspace.undo.undoStackLength).toBe(beforeUndo);
    } finally {
      await workspace.destroy();
    }
  });

  it('lets the owning action roll back every partial write from the shared executor', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: 'candidate-shared-partial-rollback',
    });
    try {
      const page = workspace.getPages()[0]!;
      const prepared = await prepareCandidateOperationExecution({
        workspace,
        page,
        resources: EMPTY_CONTEXT,
        operations: [
          { kind: 'insertNode', node: candidateNode('partial-first') },
          { kind: 'insertNode', node: candidateNode('partial-second') },
        ],
      });
      const before = snapshotHash(page);
      const beforeUndo = workspace.undo.undoStackLength;
      const order: string[] = [];

      const commit = await new WorkspaceActionRunner(workspace).run(
        'Apply candidate',
        () =>
          executePreparedCandidateOperations(prepared, {
            beforeExecute() {
              expect(page.sceneGraph.getNode('partial-first')).toBeUndefined();
              expect(page.sceneGraph.getNode('partial-second')).toBeUndefined();
              order.push('revalidated');
            },
            afterOperationApplied(operationIndex) {
              order.push(`applied-${operationIndex}`);
              if (operationIndex === 0) throw new Error('injected partial failure');
            },
          }),
      );

      expect(commit).toMatchObject({
        ok: false,
        error: {
          rolledBack: true,
          cause: expect.objectContaining({ message: 'injected partial failure' }),
        },
      });
      expect(order).toEqual(['revalidated', 'applied-0']);
      expect(snapshotHash(page)).toBe(before);
      expect(workspace.undo.undoStackLength).toBe(beforeUndo);
    } finally {
      await workspace.destroy();
    }
  });

  it('rejects forged or reused preparation capabilities and keeps helpers private', async () => {
    expect(candidatePublicApi).not.toHaveProperty('prepareCandidateOperationExecution');
    expect(candidatePublicApi).not.toHaveProperty('executePreparedCandidateOperations');

    const workspace = await WorkspaceTesting.open({
      workspaceId: 'candidate-shared-capability',
    });
    try {
      const page = workspace.getPages()[0]!;
      const forged = Object.freeze({}) as PreparedCandidateOperationExecution;
      expect(() => executePreparedCandidateOperations(forged)).toThrow(
        /unknown or already consumed/i,
      );

      const prepared = await prepareCandidateOperationExecution({
        workspace,
        page,
        resources: EMPTY_CONTEXT,
        operations: [{ kind: 'insertNode', node: candidateNode('once') }],
      });
      executePreparedCandidateOperations(prepared);
      expect(page.sceneGraph.getNode('once')).toBeDefined();
      expect(() => executePreparedCandidateOperations(prepared)).toThrow(
        /unknown or already consumed/i,
      );
    } finally {
      await workspace.destroy();
    }
  });

  it('rejects a public executor runner attached to another workspace', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: 'candidate-runner-owner',
    });
    const other = await WorkspaceTesting.open({
      workspaceId: 'candidate-runner-other-owner',
    });
    try {
      const page = workspace.getPages()[0]!;
      const result = await applyCandidateOperations({
        workspace,
        page,
        resources: EMPTY_CONTEXT,
        operations: [
          { kind: 'insertNode', node: candidateNode('wrong-runner-target') },
        ],
        runner: new WorkspaceActionRunner(other),
      });

      expect(result).toMatchObject({
        ok: false,
        diagnostics: [{ code: 'invalid-operation' }],
      });
      expect(page.sceneGraph.getNode('wrong-runner-target')).toBeUndefined();
      expect(workspace.undo.undoStackLength).toBe(0);
      expect(other.undo.undoStackLength).toBe(0);
    } finally {
      await other.destroy();
      await workspace.destroy();
    }
  });

  it('revalidates the exact runner selected after dry-run', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: 'candidate-runner-selection',
    });
    const other = await WorkspaceTesting.open({
      workspaceId: 'candidate-runner-selection-other',
    });
    try {
      const page = workspace.getPages()[0]!;
      const owningRunner = new WorkspaceActionRunner(workspace);
      const otherRunner = new WorkspaceActionRunner(other);
      let reads = 0;
      const input = {
        workspace,
        page,
        resources: EMPTY_CONTEXT,
        operations: [
          { kind: 'insertNode', node: candidateNode('runner-selection-target') },
        ],
      } as ApplyCandidateOperationsInput;
      Object.defineProperty(input, 'runner', {
        enumerable: true,
        get() {
          reads += 1;
          return reads === 3 ? otherRunner : owningRunner;
        },
      });

      const result = await applyCandidateOperations(input);

      expect(result).toMatchObject({
        ok: false,
        diagnostics: [{ code: 'invalid-operation' }],
      });
      expect(page.sceneGraph.getNode('runner-selection-target')).toBeUndefined();
      expect(workspace.undo.undoStackLength).toBe(0);
      expect(other.undo.undoStackLength).toBe(0);
    } finally {
      await other.destroy();
      await workspace.destroy();
    }
  });
});
