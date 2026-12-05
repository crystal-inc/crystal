import { it } from '@fast-check/vitest';
import fc from 'fast-check';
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
const EXPECTED_VERDICTS = [
  'INCOMPATIBLE_WORKSPACE_ROOT',
  'INVALID_WORKSPACE_UPDATE',
  'PROTECTED_ROOT_MUTATION',
  'UNKNOWN_WORKSPACE_ROOT',
  'ok',
];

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

function checkScript({
  unsharedHistory,
  ops,
}: {
  unsharedHistory: readonly RawUpdateOp[];
  ops: readonly RawUpdateOp[];
}) {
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
    expect(inspectRawWorkspaceUpdateProtection(workspace, update)).toEqual(
      verdict,
    );
    expect(Y.encodeStateAsUpdate(workspace.ydoc)).toEqual(before);
    return verdict.ok ? 'ok' : verdict.code;
  } finally {
    client.destroy();
  }
}

describe('raw workspace update protection', () => {
  it.prop([rawUpdateScript], { numRuns: 400 })(
    'answers exactly as the clone-based guard did, without changing the authority',
    (script) => {
      const verdict = checkScript(script);
      if (verdict !== undefined) expect(EXPECTED_VERDICTS).toContain(verdict);
    },
  );

  it('replays a fixed corpus covering every protection verdict', () => {
    const verdicts = new Set<string>();
    // This existing seed reached every verdict within 400 rounds. Stop
    // checking the replay when the required coverage has been demonstrated.
    for (const script of fc.sample(rawUpdateScript, {
      seed: 2060143634,
      numRuns: 400,
    })) {
      const verdict = checkScript(script);
      if (verdict !== undefined) {
        expect(EXPECTED_VERDICTS).toContain(verdict);
        verdicts.add(verdict);
      }
      if (verdicts.size === EXPECTED_VERDICTS.length) break;
    }
    expect([...verdicts].sort()).toEqual(EXPECTED_VERDICTS);
  });
});
