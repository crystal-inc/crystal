import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import type { ProgramDefinition } from '@repo/paint';
import { createTestNode } from '@repo/engine/testing';
import { ProgramDefinitionError } from '@repo/engine/programs';
import { WorkspaceDoc } from '../../src/design-document/WorkspaceDoc';
import {
  KNOWN_ROOTS,
  PROGRAMS,
} from '../../src/design-document/workspaceRoots';
import { inspectRawWorkspaceUpdateProtection } from '../../src/operations/candidate/rawWorkspaceUpdateProtection';
import { inspectWorkspaceSnapshot } from '../../src/snapshots/inspectWorkspaceSnapshot';
import { CompactLoopbackServer } from '../../src';
import { decodeSnapshot, encodeSnapshot } from '@repo/document-ops';
import { WorkspaceTesting } from '../../src/testing';

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const grain: ProgramDefinition = {
  id: 'grain',
  name: 'Grain',
  role: 'fill',
  source: 'half4 main(float2 p) { return half4(1); }',
  inputs: [
    {
      name: 'amount',
      label: 'Amount',
      type: 'number',
      min: 0,
      max: 1,
      default: 0.5,
    },
  ],
};
const glow: ProgramDefinition = {
  id: 'glow',
  name: 'Glow',
  role: 'effect',
  source: 'half4 main(float2 p) { return half4(0); }',
  inputs: [],
  bleed: 12,
};

type Opener = (workspaceId: string) => Promise<WorkspaceDoc>;
const backends: readonly [string, Opener][] = [
  [
    'yjs',
    (workspaceId) => WorkspaceTesting.open({ workspaceId, backend: 'yjs' }),
  ],
  ['compact', (workspaceId) => WorkspaceTesting.openCompact({ workspaceId })],
];

describe.each(backends)('WorkspaceDoc programs (%s)', (backend, open) => {
  it('upserts, lists and removes definitions', async () => {
    const doc = await open(`programs-crud-${backend}`);
    await doc.atomic('Add programs', () => {
      doc.programs.upsert(grain);
      doc.programs.upsert(glow);
    });
    expect(doc.programs.get('grain')).toEqual(grain);
    expect(doc.programs.list().map((d) => d.id)).toEqual(['glow', 'grain']);
    await doc.atomic('Remove', () => doc.programs.remove('glow'));
    expect(doc.programs.get('glow')).toBeUndefined();
    await doc.destroy();
  });

  it('upsert rejects an invalid definition and writes nothing', async () => {
    const doc = await open(`programs-invalid-${backend}`);
    expect(() => doc.programs.upsert({ ...grain, source: '' })).toThrow(
      ProgramDefinitionError,
    );
    expect(doc.programs.list()).toEqual([]);
    await doc.destroy();
  });

  it('subscribe reports changed ids', async () => {
    const doc = await open(`programs-subscribe-${backend}`);
    const seen: string[][] = [];
    const stop = doc.programs.subscribe((ids) => seen.push([...ids]));
    await doc.atomic('Add', () => doc.programs.upsert(grain));
    await doc.atomic('Rename', () =>
      doc.programs.upsert({ ...grain, name: 'Noise' }),
    );
    stop();
    expect(seen).toEqual([['grain'], ['grain']]);
    await doc.destroy();
  });

  it('undo restores a removed definition and redo removes it again', async () => {
    const doc = await open(`programs-undo-${backend}`);
    await doc.atomic('Add', () => doc.programs.upsert(grain));
    await doc.atomic('Edit', () =>
      doc.programs.upsert({ ...grain, name: 'Noise' }),
    );
    await doc.atomic('Remove', () => doc.programs.remove('grain'));
    expect(doc.programs.get('grain')).toBeUndefined();
    await doc.undo.undoAsync();
    expect(doc.programs.get('grain')?.name).toBe('Noise');
    await doc.undo.undoAsync();
    expect(doc.programs.get('grain')).toEqual(grain);
    await doc.undo.redoAsync();
    await doc.undo.redoAsync();
    expect(doc.programs.get('grain')).toBeUndefined();
    await doc.destroy();
  });

  it('a node referencing a missing program id loads and reports no definition', async () => {
    const doc = await open(`programs-missing-${backend}`);
    const graph = doc.getPages()[0]!.sceneGraph;
    const node = {
      ...createTestNode('rect'),
      id: 'r',
      name: 'r',
    };
    node.components.fills = {
      fills: [
        {
          paint: { type: 'program', programId: 'ghost', inputs: {} },
          opacity: 1,
          visible: true,
        },
      ],
    };
    await doc.atomic('Add', () => graph.addNode(node));
    const fill = graph.getNode('r')?.components.fills?.fills[0];
    expect(fill?.paint).toMatchObject({ type: 'program', programId: 'ghost' });
    expect(doc.programs.get('ghost')).toBeUndefined();
    await doc.destroy();
  });

  it('a snapshot with programs rebuilds them', async () => {
    const doc = await open(`programs-snapshot-${backend}`);
    await doc.atomic('Add', () => {
      doc.programs.upsert(grain);
      doc.programs.upsert(glow);
    });
    await flush();
    const snapshot = doc.captureSnapshot();
    const clone = await WorkspaceDoc.createEphemeralFromSnapshot(snapshot);
    expect(clone.backend).toBe(backend);
    expect(clone.programs.list()).toEqual([glow, grain]);
    await clone.destroy();
    await doc.destroy();
  });

  it('keeps programs across a persisted reload', async () => {
    const workspaceId = `programs-reload-${backend}-${crypto.randomUUID()}`;
    const doc = await WorkspaceDoc.open({
      workspaceId,
      backend: backend as 'yjs' | 'compact',
    });
    await doc.atomic('Add', () => doc.programs.upsert(glow));
    await flush();
    await doc.destroy();
    await new Promise((resolve) => setTimeout(resolve, 150));
    const reopened = await WorkspaceDoc.open({
      workspaceId,
      backend: backend as 'yjs' | 'compact',
    });
    expect(reopened.programs.get('glow')).toEqual(glow);
    await reopened.destroy();
  });
});

describe('programs root (yjs)', () => {
  it('is a known root whose updates pass raw-update protection', async () => {
    expect(KNOWN_ROOTS.has(PROGRAMS)).toBe(true);
    const workspace = await WorkspaceTesting.open({
      workspaceId: 'programs-protection',
      backend: 'yjs',
    });
    const peer = new Y.Doc();
    try {
      Y.applyUpdate(peer, Y.encodeStateAsUpdate(workspace.ydoc));
      const baseline = Y.encodeStateVector(peer);
      const record = new Y.Map<unknown>();
      record.set('name', 'Glow');
      record.set('role', 'effect');
      record.set('source', glow.source);
      record.set('inputs', []);
      peer.getMap<Y.Map<unknown>>(PROGRAMS).set('glow', record);
      expect(
        inspectRawWorkspaceUpdateProtection(
          workspace,
          Y.encodeStateAsUpdate(peer, baseline),
        ),
      ).toEqual({ ok: true });
    } finally {
      peer.destroy();
      await workspace.destroy();
    }
  });

  it('a snapshot holding programs passes snapshot inspection', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'programs-inspect',
      backend: 'yjs',
    });
    await doc.atomic('Add', () => doc.programs.upsert(grain));
    const { update } = doc.captureSnapshot();
    expect(
      inspectWorkspaceSnapshot(update, {
        workspaceId: 'programs-inspect',
        maxBytes: 1 << 24,
      }),
    ).toEqual({
      ok: true,
    });
    await doc.destroy();
  });

  it('a remote peer sees an upserted definition', async () => {
    const a = await WorkspaceTesting.open({
      workspaceId: 'programs-peer',
      backend: 'yjs',
    });
    const b = await WorkspaceDoc.createEphemeralFromSnapshot(
      a.captureSnapshot(),
    );
    const relay = (update: Uint8Array, origin: unknown) => {
      if (origin !== 'relay') Y.applyUpdate(b.ydoc, update, 'relay');
    };
    a.ydoc.on('update', relay);
    const seen: string[][] = [];
    b.programs.subscribe((ids) => seen.push([...ids]));
    await a.atomic('Add', () => a.programs.upsert(grain));
    expect(b.programs.get('grain')).toEqual(grain);
    expect(seen).toEqual([['grain']]);
    a.ydoc.off('update', relay);
    await Promise.all([a.destroy(), b.destroy()]);
  });
});

describe('programs (compact)', () => {
  it('a remote peer on one validating server sees an upserted definition', async () => {
    const seed = await WorkspaceTesting.openCompact({
      workspaceId: 'programs-compact-peer',
    });
    await flush();
    seed.compactDocument!.loadAllPages();
    const bytes = encodeSnapshot(seed.compactDocument!.committed, {
      clocks: true,
    });
    const server = new CompactLoopbackServer({ state: decodeSnapshot(bytes) });
    const a = await WorkspaceTesting.openCompact({
      workspaceId: 'programs-compact-peer',
      compact: { transport: server, snapshot: bytes },
    });
    const b = await WorkspaceTesting.openCompact({
      workspaceId: 'programs-compact-peer',
      compact: { transport: server, snapshot: bytes },
    });
    await a.atomic('Add', () => a.programs.upsert(glow));
    await flush();
    expect(b.programs.get('glow')).toEqual(glow);
    await a.atomic('Remove', () => a.programs.remove('glow'));
    await flush();
    expect(b.programs.get('glow')).toBeUndefined();
    await Promise.all([a.destroy(), b.destroy(), seed.destroy()]);
  });

  it('converting a Yjs document carries its programs', async () => {
    const source = await WorkspaceTesting.open({
      workspaceId: 'programs-convert',
      backend: 'yjs',
    });
    await source.atomic('Add', () => source.programs.upsert(grain));
    const compact = await WorkspaceDoc.createCompactFromWorkspace(source);
    expect(compact.programs.get('grain')).toEqual(grain);
    await compact.destroy();
    await source.destroy();
  });
});
