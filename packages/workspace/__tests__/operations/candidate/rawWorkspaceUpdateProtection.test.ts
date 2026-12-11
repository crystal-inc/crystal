import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import {
  DESIGN_AGENT_COMMITS,
  inspectHydratedRootTypes,
  SERVER_WRITE_ONLY_WORKSPACE_ROOTS,
} from '../../../src/design-document/workspaceRoots';
import { inspectRawWorkspaceUpdateProtection } from '../../../src/operations/candidate/rawWorkspaceUpdateProtection';
import { WorkspaceTesting } from '../../../src/testing';

const decodedClockBudget = vi.hoisted(() => ({ active: false, reads: 0 }));
const pendingDecodes = vi.hoisted(() => ({ count: 0 }));
vi.mock('yjs', async (importOriginal) => {
  const original = await importOriginal<typeof import('yjs')>();
  return {
    ...original,
    decodeUpdateV2: (...args: Parameters<typeof original.decodeUpdateV2>) => {
      pendingDecodes.count += 1;
      return original.decodeUpdateV2(...args);
    },
    decodeUpdate: (...args: Parameters<typeof original.decodeUpdate>) => {
      const result = original.decodeUpdate(...args);
      if (decodedClockBudget.active) {
        for (const struct of result.structs) {
          const clock = struct.id.clock;
          Object.defineProperty(struct.id, 'clock', {
            get() {
              decodedClockBudget.reads += 1;
              if (decodedClockBudget.reads > 250_000)
                throw new Error('Root lookup exhausted its clock-read budget.');
              return clock;
            },
          });
        }
      }
      return result;
    },
  };
});

describe('raw workspace update protection', () => {
  it('inspects a large nested import within a bounded lookup budget', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: 'large-nested-import-root-lookup',
    });
    const source = new Y.Doc();
    try {
      const root = source.getMap('pluginData');
      source.transact(() => {
        for (let index = 0; index < 1_000; index += 1) {
          const container = new Y.Map();
          const text = new Y.Text();
          container.set('text', text);
          root.set(String(index), container);
          text.insert(0, 'An imported text node');
        }
      });
      const update = Y.encodeStateAsUpdate(source);
      decodedClockBudget.reads = 0;
      decodedClockBudget.active = true;
      expect(inspectRawWorkspaceUpdateProtection(workspace, update)).toEqual({
        ok: true,
      });
      expect(decodedClockBudget.reads).toBeLessThan(250_000);
    } finally {
      decodedClockBudget.active = false;
      source.destroy();
      await workspace.destroy();
    }
  });

  it.each(['pluginData', DESIGN_AGENT_COMMITS])(
    'resolves %s roots through item intervals, deleted gaps and incremental updates',
    async (rootName) => {
      const workspace = await WorkspaceTesting.open({
        workspaceId: `root-lookup-${rootName}`,
      });
      const source = new Y.Doc();
      try {
        Y.applyUpdate(source, Y.encodeStateAsUpdate(workspace.ydoc));
        const baseline = Y.encodeStateVector(source);
        const root = source.getMap(rootName);
        const container = new Y.Map();
        const text = new Y.Text();
        const deleted = new Y.Map();
        container.set('text', text);
        container.set('deleted', deleted);
        root.set('lookup', container);
        text.insert(0, 'abcdefghijklmnop');
        deleted.set('child', new Y.Map());
        container.delete('deleted');
        text.insert(8, 'middle');
        text.delete(2, 4);
        const before = Y.encodeStateAsUpdate(workspace.ydoc);
        const expected =
          rootName === 'pluginData'
            ? { ok: true }
            : {
                ok: false,
                code: 'PROTECTED_ROOT_MUTATION',
                protectedRoots: [DESIGN_AGENT_COMMITS],
              };
        const update = Y.encodeStateAsUpdate(source, baseline);
        expect(inspectRawWorkspaceUpdateProtection(workspace, update)).toEqual(
          expected,
        );
        // After applying the first update to a reference, a new text edit refers
        // to an already-integrated parent and to the middle of a string item.
        const reference = await WorkspaceTesting.open({
          workspaceId: `root-lookup-reference-${rootName}`,
        });
        try {
          Y.applyUpdate(reference.ydoc, Y.encodeStateAsUpdate(source));
          const nextBaseline = Y.encodeStateVector(source);
          text.insert(1, 'next');
          expect(
            inspectRawWorkspaceUpdateProtection(
              reference,
              Y.encodeStateAsUpdate(source, nextBaseline),
            ),
          ).toEqual(expected);
        } finally {
          await reference.destroy();
        }
        expect(Y.encodeStateAsUpdate(workspace.ydoc)).toEqual(before);
      } finally {
        source.destroy();
        await workspace.destroy();
      }
    },
  );

  it('keeps the 8 MiB raw update default and allows an explicit seed limit', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: 'design-agent-large-seed-inspection',
    });
    const source = new Y.Doc();
    try {
      source.getMap('pluginData').set('large', 'x'.repeat(9 * 1024 * 1024));
      const update = Y.encodeStateAsUpdate(source);
      expect(update.byteLength).toBeGreaterThan(8 * 1024 * 1024);
      expect(
        inspectRawWorkspaceUpdateProtection(workspace, update),
      ).toMatchObject({
        ok: false,
        code: 'INVALID_WORKSPACE_UPDATE',
      });
      expect(
        inspectRawWorkspaceUpdateProtection(
          workspace,
          update,
          128 * 1024 * 1024,
        ),
      ).toEqual({
        ok: true,
      });
    } finally {
      source.destroy();
      await workspace.destroy();
    }
  });

  it('accepts dense seeds at an explicit inspection budget and still protects server-only roots', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: 'dense-seed',
    });
    const source = new Y.Doc();
    try {
      const root = source.getMap('pluginData');
      source.transact(() => {
        for (let i = 0; i < 250_001; i++) root.set(`key-${i}`, i);
      });
      const update = Y.encodeStateAsUpdate(source);
      expect(update.byteLength).toBeLessThan(8 * 1024 * 1024);
      expect(
        inspectRawWorkspaceUpdateProtection(workspace, update),
      ).toMatchObject({
        ok: false,
        code: 'INVALID_WORKSPACE_UPDATE',
      });
      expect(
        inspectRawWorkspaceUpdateProtection(
          workspace,
          update,
          128 * 1024 * 1024,
        ),
      ).toEqual({ ok: true });
      source.getMap(DESIGN_AGENT_COMMITS).set('forbidden', 'write');
      expect(
        inspectRawWorkspaceUpdateProtection(
          workspace,
          Y.encodeStateAsUpdate(source),
          128 * 1024 * 1024,
        ),
      ).toEqual({
        ok: false,
        code: 'PROTECTED_ROOT_MUTATION',
        protectedRoots: [DESIGN_AGENT_COMMITS],
      });
    } finally {
      source.destroy();
      await workspace.destroy();
    }
  }, 30000);

  it('binds the sole additive server-write-only root on fresh and hydrated workspaces', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: 'design-agent-ledger-root',
    });
    try {
      expect(SERVER_WRITE_ONLY_WORKSPACE_ROOTS).toEqual([DESIGN_AGENT_COMMITS]);
      expect(workspace.ydoc.share.get(DESIGN_AGENT_COMMITS)).toBeInstanceOf(
        Y.Map,
      );

      const hydrated = await WorkspaceTesting.openFromUpdate(
        { workspaceId: workspace.getWorkspaceId() },
        Y.encodeStateAsUpdate(workspace.ydoc),
      );
      try {
        expect(hydrated.ydoc.share.get(DESIGN_AGENT_COMMITS)).toBeInstanceOf(
          Y.Map,
        );
      } finally {
        await hydrated.destroy();
      }
    } finally {
      await workspace.destroy();
    }
  });

  it('rejects a raw Yjs update that touches the protected root before authoritative mutation', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: 'design-agent-protected-root',
    });
    const attacker = new Y.Doc();
    try {
      Y.applyUpdate(attacker, Y.encodeStateAsUpdate(workspace.ydoc));
      const baseline = Y.encodeStateVector(attacker);
      attacker
        .getMap<unknown>(DESIGN_AGENT_COMMITS)
        .set('forgedReceipt', 'attacker-controlled');
      const rawUpdate = Y.encodeStateAsUpdate(attacker, baseline);
      const authoritativeBefore = Y.encodeStateAsUpdate(workspace.ydoc);

      expect(inspectRawWorkspaceUpdateProtection(workspace, rawUpdate)).toEqual(
        {
          ok: false,
          code: 'PROTECTED_ROOT_MUTATION',
          protectedRoots: [DESIGN_AGENT_COMMITS],
        },
      );
      expect(Y.encodeStateAsUpdate(workspace.ydoc)).toEqual(
        authoritativeBefore,
      );
    } finally {
      attacker.destroy();
      await workspace.destroy();
    }
  });

  it('rejects nested, delete, clear, high-clock, and replay attacks on protected content', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: 'design-agent-protected-root-attacks',
    });
    try {
      const protectedRoot =
        workspace.ydoc.getMap<unknown>(DESIGN_AGENT_COMMITS);
      workspace.ydoc.transact(() => {
        const nested = new Y.Map<unknown>();
        nested.set('receipt', 'server-value');
        protectedRoot.set('nested', nested);
      }, 'typed-server-action');

      const attacks = [
        (root: Y.Map<unknown>) => {
          (root.get('nested') as Y.Map<unknown>).set('receipt', 'forged');
        },
        (root: Y.Map<unknown>) => {
          root.delete('nested');
        },
        (root: Y.Map<unknown>) => {
          root.clear();
        },
        (root: Y.Map<unknown>) => {
          const nested = root.get('nested') as Y.Map<unknown>;
          for (let index = 0; index < 100; index += 1) {
            nested.set('receipt', `high-clock-${index}`);
          }
        },
      ] as const;

      for (const attack of attacks) {
        const attacker = new Y.Doc();
        try {
          Y.applyUpdate(attacker, Y.encodeStateAsUpdate(workspace.ydoc));
          const baseline = Y.encodeStateVector(attacker);
          attack(attacker.getMap<unknown>(DESIGN_AGENT_COMMITS));
          expect(
            inspectRawWorkspaceUpdateProtection(
              workspace,
              Y.encodeStateAsUpdate(attacker, baseline),
            ),
          ).toMatchObject({
            ok: false,
            code: 'PROTECTED_ROOT_MUTATION',
          });
        } finally {
          attacker.destroy();
        }
      }

      const replaySource = new Y.Doc();
      try {
        const replayRoot = replaySource.getMap<unknown>(DESIGN_AGENT_COMMITS);
        replayRoot.set('replayed', 'protected-value');
        const protectedUpdate = Y.encodeStateAsUpdate(replaySource);
        Y.applyUpdate(workspace.ydoc, protectedUpdate, 'typed-server-action');
        expect(
          inspectRawWorkspaceUpdateProtection(workspace, protectedUpdate),
        ).toMatchObject({
          ok: false,
          code: 'PROTECTED_ROOT_MUTATION',
        });
      } finally {
        replaySource.destroy();
      }

      const nestedReplaySource = new Y.Doc();
      try {
        Y.applyUpdate(
          nestedReplaySource,
          Y.encodeStateAsUpdate(workspace.ydoc),
        );
        const baseline = Y.encodeStateVector(nestedReplaySource);
        const nested = nestedReplaySource
          .getMap<unknown>(DESIGN_AGENT_COMMITS)
          .get('nested') as Y.Map<unknown>;
        nested.set('receipt', 'server-accepted-nested-replay');
        const nestedReplay = Y.encodeStateAsUpdate(
          nestedReplaySource,
          baseline,
        );
        Y.applyUpdate(workspace.ydoc, nestedReplay, 'typed-server-action');
        expect(
          inspectRawWorkspaceUpdateProtection(workspace, nestedReplay),
        ).toMatchObject({
          ok: false,
          code: 'PROTECTED_ROOT_MUTATION',
        });
      } finally {
        nestedReplaySource.destroy();
      }
    } finally {
      await workspace.destroy();
    }
  });

  it('allows a known map update and rejects unknown, incompatible, or malformed updates without mutating authority', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: 'design-agent-unprotected-update',
    });
    try {
      const createUpdate = (rootName: string): Uint8Array => {
        const attacker = new Y.Doc();
        try {
          Y.applyUpdate(attacker, Y.encodeStateAsUpdate(workspace.ydoc));
          const baseline = Y.encodeStateVector(attacker);
          attacker.getMap<unknown>(rootName).set('probe', 'value');
          return Y.encodeStateAsUpdate(attacker, baseline);
        } finally {
          attacker.destroy();
        }
      };
      const authoritativeBefore = Y.encodeStateAsUpdate(workspace.ydoc);

      expect(
        inspectRawWorkspaceUpdateProtection(
          workspace,
          createUpdate('pluginData'),
        ),
      ).toEqual({ ok: true });
      expect(
        inspectRawWorkspaceUpdateProtection(
          workspace,
          createUpdate('attackerUnknownRoot'),
        ),
      ).toEqual({
        ok: false,
        code: 'UNKNOWN_WORKSPACE_ROOT',
        protectedRoots: [],
      });

      const incompatible = new Y.Doc();
      try {
        incompatible.getArray('pluginData').push(['not-a-map']);
        expect(
          inspectRawWorkspaceUpdateProtection(
            workspace,
            Y.encodeStateAsUpdate(incompatible),
          ),
        ).toEqual({
          ok: false,
          code: 'INCOMPATIBLE_WORKSPACE_ROOT',
          protectedRoots: [],
        });
      } finally {
        incompatible.destroy();
      }
      expect(
        inspectRawWorkspaceUpdateProtection(
          workspace,
          Uint8Array.from([255, 0, 255]),
        ),
      ).toEqual({
        ok: false,
        code: 'INVALID_WORKSPACE_UPDATE',
        protectedRoots: [],
      });
      const futureDeleteSource = new Y.Doc();
      try {
        const futureRoot = futureDeleteSource.getMap<unknown>('pluginData');
        futureRoot.set('future', 'value');
        const futureState = Y.encodeStateVector(futureDeleteSource);
        futureRoot.delete('future');
        expect(
          inspectRawWorkspaceUpdateProtection(
            workspace,
            Y.encodeStateAsUpdate(futureDeleteSource, futureState),
          ),
        ).toEqual({
          ok: false,
          code: 'INVALID_WORKSPACE_UPDATE',
          protectedRoots: [],
        });
      } finally {
        futureDeleteSource.destroy();
      }
      expect(Y.encodeStateAsUpdate(workspace.ydoc)).toEqual(
        authoritativeBefore,
      );
    } finally {
      await workspace.destroy();
    }
  });

  it('judges pending structs a gap-filling update would integrate, so a root sequence cannot enter past a gap', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: 'raw-update-clock-gap',
    });
    const writer = new Y.Doc();
    writer.clientID = 4242;
    try {
      writer.getMap<unknown>('pluginData').set('filler', 'value');
      const filler = Y.encodeStateAsUpdate(writer);
      const afterFiller = Y.encodeStateVector(writer);
      writer.getArray<unknown>('images').push(['not-a-map']);
      const pastGap = Y.encodeStateAsUpdate(writer, afterFiller);

      // Sent without the history before it, the sequence cannot integrate:
      // the authority keeps it pending, as it always has.
      expect(inspectRawWorkspaceUpdateProtection(workspace, pastGap)).toEqual({
        ok: true,
      });
      const beforeGap = Y.encodeStateAsUpdate(workspace.ydoc);
      Y.applyUpdate(workspace.ydoc, pastGap);
      const withPending = Y.encodeStateAsUpdate(workspace.ydoc);

      // The update that fills the gap would integrate it, so it is refused
      // for what it would land, and the authority is left as it was.
      expect(inspectRawWorkspaceUpdateProtection(workspace, filler)).toEqual({
        ok: false,
        code: 'INCOMPATIBLE_WORKSPACE_ROOT',
        protectedRoots: [],
      });
      expect(Y.encodeStateAsUpdate(workspace.ydoc)).toEqual(withPending);
      const reopened = new Y.Doc();
      try {
        Y.applyUpdate(reopened, withPending);
        expect(() => inspectHydratedRootTypes(reopened)).not.toThrow();
      } finally {
        reopened.destroy();
      }

      // Another client's ordinary edit is not held up by that pending content,
      // and does not pay to read it.
      const peer = new Y.Doc();
      try {
        Y.applyUpdate(peer, beforeGap);
        const baseline = Y.encodeStateVector(peer);
        peer.getMap<unknown>('pluginData').set('ordinary', 'edit');
        pendingDecodes.count = 0;
        expect(
          inspectRawWorkspaceUpdateProtection(
            workspace,
            Y.encodeStateAsUpdate(peer, baseline),
          ),
        ).toEqual({ ok: true });
        expect(pendingDecodes.count).toBe(0);
      } finally {
        peer.destroy();
      }
    } finally {
      writer.destroy();
      await workspace.destroy();
    }
  });

  it('judges a pending struct that reaches past an update struct starting at the same clock', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: 'raw-update-clock-gap-overlap',
    });
    const writer = new Y.Doc();
    writer.clientID = 4243;
    const rival = new Y.Doc();
    rival.clientID = 4243;
    try {
      writer.getMap<unknown>('pluginData').set('filler', 'value');
      const afterFiller = Y.encodeStateVector(writer);
      // One struct, clocks 1-3, of sequence content in a root.
      writer.getArray<unknown>('images').insert(0, ['a', 'b', 'c']);
      Y.applyUpdate(workspace.ydoc, Y.encodeStateAsUpdate(writer, afterFiller));

      // The same client fills the gap with a one-clock struct at clock 1.
      rival.getMap<unknown>('pluginData').set('filler', 'value');
      rival.getMap<unknown>('pluginData').set('short', 'value');
      expect(
        inspectRawWorkspaceUpdateProtection(
          workspace,
          Y.encodeStateAsUpdate(rival),
        ),
      ).toEqual({
        ok: false,
        code: 'INCOMPATIBLE_WORKSPACE_ROOT',
        protectedRoots: [],
      });
    } finally {
      rival.destroy();
      writer.destroy();
      await workspace.destroy();
    }
  });
});
