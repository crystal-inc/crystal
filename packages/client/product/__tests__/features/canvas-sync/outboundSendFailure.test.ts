/**
 * The one call carrying every outbound edit, when it fails.
 *
 * `send` is fire-and-forget by design: a change a person makes in Crystal has no
 * inbound frame to answer, so the session pushes and nobody awaits the result.
 * Fire-and-forget is not the same as fire and never find out, and this call was
 * the second one — a `.catch` that reported through `devTrace` alone, which
 * opens `if (!store) return` and whose only non-test installer sits behind
 * `import.meta.env.DEV`. So in the configuration a designer actually runs, the
 * edit went nowhere and nothing anywhere said so.
 *
 * Every case here therefore asserts the CONSOLE, and asserts first that no trace
 * store is installed — which is what makes this test a statement about a shipped
 * build rather than about a development one. Nothing is retried: the session's
 * baseline only advances on success, so the next change derives the same work
 * again. What is required is that the failure is SAID.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDevTraceStore } from '@repo/shared';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { canvasSyncRecordsFor, type WorkspaceDoc } from '@repo/workspace';
import { createCanvasSyncBridge, type CanvasSyncBridge } from '@/features/canvas-sync/canvasSyncBridge';
import { createWorkspaceDocumentPort } from '@/features/canvas-sync/workspaceDocumentPort';
import { fakeLocalBridge, type FakeLocalBridge } from './_fakeLocalBridge';
import { fakeCanvasClient, type ClientNode, type FakeCanvasClient } from './_fakeCanvasClient';

const PAGE: Record<string, Partial<ClientNode>> = {
  'fig-1': { kind: 'rect', index: 0, properties: { name: 'Hero', x: 0, y: 0 } },
};

interface Harness {
  readonly doc: WorkspaceDoc;
  readonly bridge: FakeLocalBridge;
  readonly sync: CanvasSyncBridge;
  readonly client: FakeCanvasClient;
}

describe('an outbound push that fails is not a silence', () => {
  let harness: Harness;
  let warnings: string[];
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `canvas-sync-send-${Math.random().toString(36).slice(2)}`,
    });
    const bridge = fakeLocalBridge();
    const sync = createCanvasSyncBridge({
      bridge: bridge.host,
      document: createWorkspaceDocumentPort({ doc }),
      records: canvasSyncRecordsFor(doc),
      host: { name: 'Crystal', version: 'test' },
    });
    await sync.start();
    const client = fakeCanvasClient({
      bridge,
      connectionId: 'c1',
      fileKey: 'client-file-1',
      fileName: 'Cover',
      pageKey: 'client-page-1',
      pageName: 'Cover',
      nodes: PAGE,
    });
    await client.pair('client');
    await bridge.settle();
    harness = { doc, bridge, sync, client };

    warnings = [];
    warn = vi.spyOn(console, 'warn').mockImplementation((...parts: unknown[]) => {
      warnings.push(parts.map((part) => String(part)).join(' '));
    });
  });

  afterEach(async () => {
    warn.mockRestore();
    await harness.sync.stop();
    await harness.doc.destroy();
  });

  /** A person moving something on the Crystal canvas, as one labeled action. */
  const moveInCrystal = async (name: string, x: number): Promise<void> => {
    const graph = harness.doc.getPages()[0]!.sceneGraph;
    const id = [...graph.getAllNodes().values()].find((node) => node.name === name)!.id;
    await harness.doc.atomic('Move', () => {
      graph.updateComponent(id, 'transform', { x, y: 0 });
    });
    await harness.bridge.settle();
  };

  it('says so in the console, which is the only channel a shipped build has', async () => {
    // The precondition that makes this test mean what it says. With a trace
    // store installed the `devTrace` beside the console line would also record
    // the failure, and a console assertion could pass on the strength of a
    // channel a designer's build does not have.
    expect(getDevTraceStore()).toBeNull();

    harness.bridge.host.send = () => Promise.reject(new Error('the socket went away'));
    await moveInCrystal('Hero', 420);

    // Named, not merely counted: which connection stopped taking frames, and
    // why. A designer's build gets one line and no surrounding events to read
    // it against, so the line has to carry both.
    const said = warnings.join('\n');
    expect(said).toContain('[canvas sync]');
    expect(said).toContain('c1');
    expect(said).toContain('the socket went away');
  });

  it('says so when the failure is thrown rather than rejected', async () => {
    // The half a `.catch` could never see. `encodeFrame` and the shell's `send`
    // are both evaluated while the promise chain is being BUILT, before there is
    // anything to reject — so a synchronous throw from either walked straight
    // past the handler that exists to notice it and became an ordinary
    // exception in whatever happened to be driving the session.
    harness.bridge.host.send = () => {
      throw new Error('the frame could not be encoded');
    };
    await moveInCrystal('Hero', 640);

    const said = warnings.join('\n');
    expect(said).toContain('[canvas sync]');
    expect(said).toContain('the frame could not be encoded');
  });
});
