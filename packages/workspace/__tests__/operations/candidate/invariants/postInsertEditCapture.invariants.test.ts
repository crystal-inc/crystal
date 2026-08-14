import {
  encodeNativeSceneSnapshot,
  hashNativeSceneSnapshot,
} from '@repo/engine/serialization';
import type { BaseNode } from '@repo/engine/nodes';
import fc from 'fast-check';
import * as Y from 'yjs';
import { describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '../../../../src/testing';
import {
  createPostInsertEditCaptureSession,
  type PostInsertEditClockPort,
} from '../../../../src/operations/candidate/postInsertEditCapture';
import type { CandidateCommitReceiptV1 } from '../../../../src/operations/candidate/candidateCommitContracts';
import type { PostInsertEditBatchV1 } from '../../../../src/operations/candidate/postInsertEditContract';
import { projectPostInsertEditPrivacy } from '../../../../src/operations/candidate/postInsertEditPrivacyProjection';
import { candidateCommitLedgerFor } from '../../../../src/operations/candidate/candidateCommitLedger';
import { issuePostInsertEditCaptureBaselineAuthority } from '../../../../src/operations/candidate/postInsertEditCaptureBaseline';

const DIGEST_A = `sha256:${'a'.repeat(64)}`;
const DIGEST_B = `sha256:${'b'.repeat(64)}`;

type Edit = 'direct' | 'outside' | 'ephemeral' | 'remote' | 'undo' | 'redo';

function rect(id: string, parentId: string | null = null): BaseNode {
  return {
    id,
    type: 'rect',
    name: id === 'generated-root' ? 'prompt-sentinel thesis-sentinel' : id,
    parentId,
    components: {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
      appearance: {
        opacity: 1,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
      fills: {
        fills: [
          {
            paint: {
              type: 'solid',
              color: { r: 0.123, g: 0.456, b: 0.789, a: 1 },
            },
            opacity: 1,
            visible: true,
          },
        ],
      },
    },
  };
}

describe('post-insert edit capture invariants', () => {
  it('bounded generated streams equal the independently counted attributable subsequence', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.constantFrom<Edit>(
            'direct',
            'outside',
            'ephemeral',
            'remote',
            'undo',
            'redo',
          ),
          {
            maxLength: 24,
          },
        ),
        async (edits) => {
          const workspace = await WorkspaceTesting.open({
            workspaceId: `capture-property-${crypto.randomUUID()}`,
          });
          const graph = workspace.getPages()[0]!.sceneGraph;
          await workspace.atomic('candidate commit', () => {
            graph.addNode(rect('generated-root'));
            graph.addNode(rect('outside-root'));
          });
          workspace.undo.clear();
          const remote = await WorkspaceTesting.openFromUpdate(
            { workspaceId: workspace.getWorkspaceId() },
            Y.encodeStateAsUpdate(workspace.ydoc),
          );
          const receipt: CandidateCommitReceiptV1 = {
            commitId: 'commit-property',
            commitIdempotencyKey: 'key-property',
            capabilityHash: DIGEST_A,
            decisionHash: DIGEST_B,
            operationHash: DIGEST_A,
            placementOperationHash: DIGEST_B,
            copyRiskDecisionHash: DIGEST_A,
            disciplinePolicyHash: DIGEST_B,
            previousSnapshotHash: DIGEST_A,
            committedSnapshotHash: hashNativeSceneSnapshot(
              encodeNativeSceneSnapshot(graph, graph.getRootIds()),
            ),
            createdRootNodeIds: ['generated-root'],
            touchedParentNodeIds: [],
            undoGroupId: 'undo-property',
          };
          workspace.ydoc.transact(() => {
            candidateCommitLedgerFor(workspace).writeSuccess({
              receipt,
              nonceHash: DIGEST_A,
            });
          }, workspace);
          const baselineAuthority = issuePostInsertEditCaptureBaselineAuthority(
            workspace,
            receipt,
          );
          workspace.undo.clear();
          const batches: PostInsertEditBatchV1[] = [];
          const testClock: PostInsertEditClockPort = { now: () => 0 };
          const session = createPostInsertEditCaptureSession({
            consent: 'granted',
            workspace,
            runId: 'run-property',
            decisionHash: DIGEST_B,
            receipt,
            baselineAuthority,
            capturePolicyHash: DIGEST_A,
            sessionId: 'session-property',
            clock: testClock,
            sink: { write: async (batch) => void batches.push(batch) },
          });

          let x = 0;
          const expected = { direct: 0, undo: 0, redo: 0 };
          const undoModel: boolean[] = [];
          const redoModel: boolean[] = [];
          for (const edit of edits) {
            x += 1;
            if (edit === 'direct') {
              await workspace.atomic(`direct-${x}`, () => {
                graph.updateComponent('generated-root', 'transform', { x });
              });
              expected.direct += 1;
              undoModel.push(true);
              redoModel.length = 0;
            } else if (edit === 'outside') {
              await workspace.atomic(`outside-${x}`, () => {
                graph.updateComponent('outside-root', 'transform', { x });
              });
              undoModel.push(false);
              redoModel.length = 0;
            } else if (edit === 'ephemeral') {
              workspace.ephemeralLive(() => {
                graph.updateComponent('generated-root', 'appearance', {
                  opacity: ((x % 9) + 1) / 10,
                });
              });
            } else if (edit === 'remote') {
              let update: Uint8Array | undefined;
              const receive = (next: Uint8Array) => {
                update = next;
              };
              remote.ydoc.on('update', receive);
              remote.getPages()[0]!.sceneGraph.updateNode('generated-root', {
                name: `remote-name-${x}`,
              });
              remote.ydoc.off('update', receive);
              Y.applyUpdate(workspace.ydoc, update!);
            } else if (edit === 'undo' && workspace.undo.canUndo()) {
              await workspace.undo.undoAsync();
              const attributed = undoModel.pop()!;
              redoModel.push(attributed);
              if (attributed) expected.undo += 1;
            } else if (edit === 'redo' && workspace.undo.canRedo()) {
              await workspace.undo.redoAsync();
              const attributed = redoModel.pop()!;
              undoModel.push(attributed);
              if (attributed) expected.redo += 1;
            }
          }
          await session.flush();

          const actual = batches.reduce(
            (sum, batch) => ({
              direct: sum.direct + batch.sourceCounts.direct,
              undo: sum.undo + batch.sourceCounts.undo,
              redo: sum.redo + batch.sourceCounts.redo,
            }),
            { direct: 0, undo: 0, redo: 0 },
          );
          expect(actual).toEqual(expected);
          expect(
            batches.reduce((sum, batch) => sum + batch.transactionCount, 0),
          ).toBe(expected.direct + expected.undo + expected.redo);
          await session.close();
          await remote.destroy();
          await workspace.destroy();
        },
      ),
      { numRuns: 35 },
    );
  });

  it('serialized representative batches recursively contain no private or presentation sentinels', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: `capture-privacy-${crypto.randomUUID()}`,
    });
    const graph = workspace.getPages()[0]!.sceneGraph;
    await workspace.atomic('candidate commit', () =>
      graph.addNode(rect('generated-root')),
    );
    workspace.undo.clear();
    const receipt: CandidateCommitReceiptV1 = {
      commitId: 'commit-privacy',
      commitIdempotencyKey: 'key-privacy',
      capabilityHash: DIGEST_A,
      decisionHash: DIGEST_B,
      operationHash: DIGEST_A,
      placementOperationHash: DIGEST_B,
      copyRiskDecisionHash: DIGEST_A,
      disciplinePolicyHash: DIGEST_B,
      previousSnapshotHash: DIGEST_A,
      committedSnapshotHash: hashNativeSceneSnapshot(
        encodeNativeSceneSnapshot(graph, graph.getRootIds()),
      ),
      createdRootNodeIds: ['generated-root'],
      touchedParentNodeIds: [],
      undoGroupId: 'undo-privacy',
    };
    workspace.ydoc.transact(() => {
      candidateCommitLedgerFor(workspace).writeSuccess({
        receipt,
        nonceHash: DIGEST_A,
      });
    }, workspace);
    const baselineAuthority = issuePostInsertEditCaptureBaselineAuthority(
      workspace,
      receipt,
    );
    workspace.undo.clear();
    const batches: PostInsertEditBatchV1[] = [];
    const session = createPostInsertEditCaptureSession({
      consent: 'granted',
      workspace,
      runId: 'run-privacy',
      decisionHash: DIGEST_B,
      receipt,
      baselineAuthority,
      capturePolicyHash: DIGEST_A,
      sessionId: 'session-privacy',
      clock: { now: () => 0 },
      sink: { write: async (batch) => void batches.push(batch) },
    });
    await workspace.atomic('private metadata edit', () => {
      graph.updateNode('generated-root', {
        name: 'raw-text-sentinel raw-paint-sentinel raw-image-sentinel raw-node-value-sentinel',
      });
    });
    await session.flush();
    const serialized = JSON.stringify(batches);

    for (const sentinel of [
      'prompt-sentinel',
      'thesis-sentinel',
      'raw-text-sentinel',
      'raw-paint-sentinel',
      'raw-image-sentinel',
      'raw-node-value-sentinel',
      'pick-sentinel',
      'presentation-order-sentinel',
    ]) {
      expect(serialized).not.toContain(sentinel);
    }
    await session.close();
    await workspace.destroy();
  });

  it('accepts exactly 10,000 projected nodes and refuses 10,001', () => {
    const allowed = new Map<string, BaseNode>();
    for (let index = 0; index < 10_000; index += 1) {
      const node = rect(`node-${index}`);
      allowed.set(node.id, node);
    }
    expect(projectPostInsertEditPrivacy(allowed)).toHaveLength(10_000);

    const extra = rect('node-10000');
    allowed.set(extra.id, extra);
    expect(() => projectPostInsertEditPrivacy(allowed)).toThrow(
      'Invalid post-insert edit privacy projection',
    );
  });
});
