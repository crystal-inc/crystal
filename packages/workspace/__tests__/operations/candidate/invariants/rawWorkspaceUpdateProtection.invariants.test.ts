import { it } from '@fast-check/vitest';
import { afterAll, beforeAll, describe, expect } from 'vitest';
import * as Y from 'yjs';
import { DESIGN_AGENT_COMMITS } from '../../../../src/design-document/workspaceRoots';
import type { WorkspaceDoc } from '../../../../src/design-document/WorkspaceDoc';
import { inspectRawWorkspaceUpdateProtection } from '../../../../src/operations/candidate/rawWorkspaceUpdateProtection';
import { WorkspaceTesting } from '../../../../src/testing';
import { inspectWithClone } from './_cloneOracle';
import {
  applyRawUpdateOp,
  rawUpdateScript,
  type RawUpdateOp,
} from './_rawUpdateArbitraries';

let workspace: WorkspaceDoc;
const verdicts = new Set<string>();

beforeAll(async () => {
  workspace = await WorkspaceTesting.open({
    workspaceId: 'raw-update-guard-invariants',
  });
  // Authority already holds ordinary nested content and server-written protected content.
  workspace.ydoc.transact(() => {
    const plugin = workspace.ydoc.getMap<unknown>('pluginData');
    const holder = new Y.Map<unknown>();
    const text = new Y.Text();
    holder.set('text', text);
    plugin.set('container', holder);
    text.insert(0, 'existing text');
    const protectedRoot = workspace.ydoc.getMap<unknown>(DESIGN_AGENT_COMMITS);
    const nested = new Y.Map<unknown>();
    nested.set('receipt', 'server-value');
    protectedRoot.set('container', nested);
  }, 'typed-server-action');
});

afterAll(async () => {
  await workspace.destroy();
  // Agreement means something only if the scripts reached every verdict.
  expect([...verdicts].sort()).toEqual([
    'INCOMPATIBLE_WORKSPACE_ROOT',
    'INVALID_WORKSPACE_UPDATE',
    'PROTECTED_ROOT_MUTATION',
    'UNKNOWN_WORKSPACE_ROOT',
    'ok',
  ]);
});

function apply(doc: Y.Doc, ops: readonly RawUpdateOp[]): void {
  for (const op of ops) {
    try {
      applyRawUpdateOp(doc, op);
    } catch {
      // A root already bound as another type cannot be reused by that client; skip the op.
    }
  }
}

describe('raw workspace update protection', () => {
  it.prop([rawUpdateScript], { numRuns: 400 })(
    'answers exactly as the clone-based guard did, without changing the authority',
    ({ unsharedHistory, ops }) => {
      const before = Y.encodeStateAsUpdate(workspace.ydoc);
      const client = new Y.Doc();
      try {
        Y.applyUpdate(client, before);
        apply(client, unsharedHistory);
        // The update starts after the client's own history, so when that history
        // never reached the authority the update depends on structs it lacks.
        const from = Y.encodeStateVector(client);
        apply(client, ops);
        const update = Y.encodeStateAsUpdate(client, from);
        if (update.byteLength <= 2) return;
        const verdict = inspectWithClone(workspace, update);
        verdicts.add(verdict.ok ? 'ok' : verdict.code);
        expect(inspectRawWorkspaceUpdateProtection(workspace, update)).toEqual(
          verdict,
        );
        expect(Y.encodeStateAsUpdate(workspace.ydoc)).toEqual(before);
      } finally {
        client.destroy();
      }
    },
  );
});
