import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { DESIGN_AGENT_COMMITS } from '../../../src/design-document/workspaceRoots';
import { inspectLocalWorkspaceTransaction } from '../../../src/operations/candidate/rawWorkspaceUpdateProtection';
import { WorkspaceTesting } from '../../../src/testing';

/** The transaction a local write produced, as the document's update event hands it over. */
async function inspectWrite(write: (doc: Y.Doc) => void) {
  const workspace = await WorkspaceTesting.open({
    workspaceId: `local-transaction-${Math.random()}`,
  });
  let result: ReturnType<typeof inspectLocalWorkspaceTransaction> | undefined;
  const onUpdate = (
    _update: Uint8Array,
    _origin: unknown,
    _doc: Y.Doc,
    transaction: Y.Transaction,
  ) => {
    result = inspectLocalWorkspaceTransaction(transaction);
  };
  workspace.ydoc.on('update', onUpdate);
  try {
    workspace.ydoc.transact(() => write(workspace.ydoc));
    return result;
  } finally {
    workspace.ydoc.off('update', onUpdate);
    await workspace.destroy();
  }
}

describe('local workspace transaction protection', () => {
  it('admits ordinary writes, nested and deleting ones included', async () => {
    expect(
      await inspectWrite((doc) => {
        const pages = doc.getMap('pages');
        const page = [...pages.values()][0] as Y.Map<unknown>;
        const nodes = page.get('nodes') as Y.Map<unknown>;
        const node = new Y.Map();
        nodes.set('n', node);
        node.set('sys:id', 'n');
        nodes.delete('n');
        doc.getMap('pluginData').set('x', 1);
      }),
    ).toEqual({ ok: true });
  });

  it('refuses a write to a server-only root', async () => {
    expect(
      await inspectWrite((doc) => {
        doc.getMap(DESIGN_AGENT_COMMITS).set('forged', 1);
      }),
    ).toEqual({
      ok: false,
      code: 'PROTECTED_ROOT_MUTATION',
      protectedRoots: [DESIGN_AGENT_COMMITS],
    });
  });

  it('refuses a write to an unknown root', async () => {
    expect(
      await inspectWrite((doc) => {
        doc.getMap('mystery').set('x', 1);
      }),
    ).toMatchObject({ ok: false, code: 'UNKNOWN_WORKSPACE_ROOT' });
  });
});
