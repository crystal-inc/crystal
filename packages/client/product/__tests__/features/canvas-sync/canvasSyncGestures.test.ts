/**
 * A gesture carried while it happens, against a REAL `WorkspaceDoc`.
 *
 * The claims here are the ones only a real document can answer: whether the
 * element actually moves before the pointer comes up, whether the undo stack
 * grew by one entry or by thirty, and — the one this ticket says is easiest to
 * satisfy falsely — whether the canvas is QUIET after a stream from both sides
 * at once. Convergence is not quiet. An oscillation converges over and over.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { BaseNode } from '@repo/engine';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { canvasSyncRecordsFor, type WorkspaceDoc } from '@repo/workspace';
import { createCanvasSyncBridge } from '@/features/canvas-sync/canvasSyncBridge';
import {
  createWorkspaceDocumentPort,
  type LiveGestureProjector,
  type LiveGestureSource,
} from '@/features/canvas-sync/workspaceDocumentPort';
import { fakeLocalBridge, type FakeLocalBridge } from './_fakeLocalBridge';
import { fakeCanvasClient, type FakeCanvasClient } from './_fakeCanvasClient';

/**
 * A gesture the person at this Crystal is making, with no canvas involved.
 *
 * The shipped source reads the renderer's authored-edit projection, whose
 * coordinate encoding is the renderer's to decode. What canvas sync depends on
 * is narrower and is exactly what this supplies: something that says whether a
 * hand is moving, projects the elements it is moving, and says when it moves.
 */
function fakeGesture(): LiveGestureSource & {
  move(nodeId: string, transform: { x: number; y: number }): void;
  end(): void;
} {
  let moving = new Map<string, { x: number; y: number }>();
  let active = false;
  const listeners = new Set<() => void>();
  const notify = (): void => {
    for (const listener of [...listeners]) listener();
  };
  return {
    capture(): LiveGestureProjector | null {
      if (!active) return null;
      const frame = new Map(moving);
      return (_graph, node) => {
        const held = frame.get(node.id);
        if (held === undefined) return node;
        return {
          ...node,
          components: { ...node.components, transform: { ...node.components.transform, ...held } },
        };
      };
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    move(nodeId, transform) {
      active = true;
      moving.set(nodeId, transform);
      notify();
    },
    end() {
      active = false;
      moving = new Map();
      notify();
    },
  };
}

describe('canvas sync — a gesture, against a real document', () => {
  let doc: WorkspaceDoc;
  let bridge: FakeLocalBridge;
  let sync: ReturnType<typeof createCanvasSyncBridge>;
  let client: FakeCanvasClient;
  let gesture: ReturnType<typeof fakeGesture>;

  beforeEach(async () => {
    doc = await WorkspaceTesting.open({
      workspaceId: `canvas-sync-gestures-${Math.random().toString(36).slice(2)}`,
    });

    bridge = fakeLocalBridge();
    gesture = fakeGesture();
    sync = createCanvasSyncBridge({
      bridge: bridge.host,
      document: createWorkspaceDocumentPort({ doc, liveGesture: gesture }),
      records: canvasSyncRecordsFor(doc),
      host: { name: 'Crystal', version: 'test' },
      // Short enough that a soak test drives hundreds of ticks without waiting
      // out a real clock, and long enough that several pointer moves still land
      // inside one interval — which is the property the ticker is for.
      liveTickMs: 5,
    });
    await sync.start();

    client = fakeCanvasClient({
      bridge,
      connectionId: 'c1',
      fileKey: 'client-file-1',
      fileName: 'Cover',
      pageKey: 'client-page-1',
      pageName: 'Cover',
      nodes: {
        'fig-1': { kind: 'rect', index: 0, properties: { name: 'Hero', x: 0, y: 0 } },
        'fig-2': { kind: 'rect', index: 1, properties: { name: 'Badge', x: 300, y: 300 } },
      },
    });
    await client.pair('client');
    await bridge.settle();
  });

  afterEach(async () => {
    await sync.stop();
    await doc.destroy();
  });

  const graph = () => doc.getPages()[0]!.sceneGraph;
  const built = (name: string): BaseNode => [...graph().getAllNodes().values()].find((node) => node.name === name)!;
  const nodeAt = (name: string) => built(name).components.transform;

  it('follows a foreign drag before the pointer comes up', async () => {
    for (let frame = 1; frame <= 10; frame += 1) {
      await client.dragLive('fig-1', frame * 30, frame * 15);
      await bridge.settle();
    }

    // The element has moved HERE, with nobody having let go over there.
    expect(nodeAt('Hero').x).toBeCloseTo(300, 3);

    await client.drop();
    await bridge.settle();
    expect(nodeAt('Hero')).toMatchObject({ x: expect.closeTo(300, 3), y: expect.closeTo(150, 3) });
  });

  it('spends one undo entry on a whole foreign gesture, and undo takes all of it back', async () => {
    const before = doc.undo.undoStackLength;
    const start = { ...nodeAt('Hero') };

    for (let frame = 1; frame <= 12; frame += 1) {
      await client.dragLive('fig-1', frame * 25, 0);
      await bridge.settle();
    }
    // The whole drag so far has cost nothing: previews are written through the
    // document's untracked channel.
    expect(doc.undo.undoStackLength).toBe(before);

    await client.drop();
    await bridge.settle();

    // Exactly one entry for one movement — not one per tick.
    expect(doc.undo.undoStackLength).toBe(before + 1);
    expect(nodeAt('Hero').x).toBeCloseTo(300, 3);

    // And it is the RIGHT entry. Undoing has to land where the element was
    // before the gesture began, not where the last tick left it — which is what
    // the revert-then-reapply is for, and what a design that simply wrote the
    // last leg through the runner would get wrong.
    doc.undo.undo();
    expect(nodeAt('Hero').x).toBeCloseTo(start.x, 3);
    expect(nodeAt('Hero').y).toBeCloseTo(start.y, 3);
  });

  it('puts a foreign gesture back when the connection dies mid-drag', async () => {
    const start = { ...nodeAt('Hero') };
    const entries = doc.undo.undoStackLength;

    for (let frame = 1; frame <= 5; frame += 1) {
      await client.dragLive('fig-1', frame * 40, frame * 40);
      await bridge.settle();
    }
    expect(nodeAt('Hero').x).not.toBeCloseTo(start.x, 3);

    // The socket goes away with the pointer still down. Nobody will ever say
    // where it stopped, and what the document holds is not on its undo stack —
    // so the honest document is the one from before the gesture.
    bridge.disconnect('c1');
    await bridge.settle();

    expect(nodeAt('Hero').x).toBeCloseTo(start.x, 3);
    expect(nodeAt('Hero').y).toBeCloseTo(start.y, 3);
    // And it left no entry behind for the person to wonder about: a gesture
    // nobody finished is not a change anybody made.
    expect(doc.undo.undoStackLength).toBe(entries);
  });

  it('carries a Crystal gesture out while the pointer is still down', async () => {
    const heroId = built('Hero').id;

    // Crystal's own drag does not touch the document at all — the preview lives
    // outside it. If the port only watched the document there would be nothing
    // to send until the pointer came up, which is the jump this replaces.
    for (let frame = 1; frame <= 6; frame += 1) {
      gesture.move(heroId, { x: frame * 20, y: frame * 10 });
      await bridge.settle();
    }

    expect(client.position('fig-1').x).toBeGreaterThan(0);

    // The pointer comes up. The order is the product's, not a convenience: a
    // committed gesture WRITES and then releases its preview, so by the time the
    // projection goes away the document already holds the value. A gesture that
    // releases without writing is a CANCEL, and that is the case below.
    await doc.atomic('Move', () => {
      graph().updateComponent(heroId, 'transform', { x: 120, y: 60 });
    });
    gesture.end();
    await bridge.settle();

    expect(client.position('fig-1')).toMatchObject({ x: expect.closeTo(120, 3), y: expect.closeTo(60, 3) });
  });

  it('carries a Crystal gesture that was CANCELLED back to where it started', async () => {
    const heroId = built('Hero').id;
    const start = { ...nodeAt('Hero') };

    for (let frame = 1; frame <= 4; frame += 1) {
      gesture.move(heroId, { x: frame * 50, y: 0 });
      await bridge.settle();
    }
    expect(client.position('fig-1').x).toBeGreaterThan(0);

    // Escape. The document never moved, so nothing commits — and the far side
    // has to be told, or it keeps the last preview for ever.
    gesture.end();
    await bridge.settle();

    expect(nodeAt('Hero').x).toBeCloseTo(start.x, 3);
    expect(client.position('fig-1')).toMatchObject({ x: expect.closeTo(start.x, 3) });
  });
});

describe('canvas sync — a soak, both hands moving at once', () => {
  let doc: WorkspaceDoc;
  let bridge: FakeLocalBridge;
  let sync: ReturnType<typeof createCanvasSyncBridge>;
  let client: FakeCanvasClient;
  let gesture: ReturnType<typeof fakeGesture>;

  beforeEach(async () => {
    doc = await WorkspaceTesting.open({
      workspaceId: `canvas-sync-soak-${Math.random().toString(36).slice(2)}`,
    });

    bridge = fakeLocalBridge();
    gesture = fakeGesture();
    sync = createCanvasSyncBridge({
      bridge: bridge.host,
      document: createWorkspaceDocumentPort({ doc, liveGesture: gesture }),
      records: canvasSyncRecordsFor(doc),
      host: { name: 'Crystal', version: 'test' },
      liveTickMs: 5,
    });
    await sync.start();

    client = fakeCanvasClient({
      bridge,
      connectionId: 'c1',
      fileKey: 'client-file-1',
      fileName: 'Cover',
      pageKey: 'client-page-1',
      pageName: 'Cover',
      nodes: {
        'fig-1': { kind: 'rect', index: 0, properties: { name: 'Hero', x: 0, y: 0 } },
        'fig-2': { kind: 'rect', index: 1, properties: { name: 'Badge', x: 300, y: 300 } },
      },
    });
    await client.pair('client');
    await bridge.settle();
  });

  afterEach(async () => {
    await sync.stop();
    await doc.destroy();
  });

  const graph = () => doc.getPages()[0]!.sceneGraph;
  const built = (name: string): BaseNode => [...graph().getAllNodes().values()].find((node) => node.name === name)!;
  const nodeAt = (name: string) => built(name).components.transform;

  it('ends QUIET after ten ticks a second from both sides at once', async () => {
    const badgeId = built('Badge').id;

    // Twenty frames each way, interleaved, each side dragging a DIFFERENT
    // element so neither is simply losing every tie. Ten ticks a second in both
    // directions is the load that turns a small echo leak into an oscillation,
    // which is why this test exists rather than the slower one beside it.
    for (let frame = 1; frame <= 20; frame += 1) {
      await client.dragLive('fig-1', frame * 7, frame * 3);
      gesture.move(badgeId, { x: 300 + frame * 5, y: 300 + frame * 2 });
      await bridge.settle();
    }

    // Both pointers come up. Crystal's gesture commits the way a real one does:
    // the labeled action lands the final value FIRST and the preview is released
    // afterwards, so the document already holds it when the projection goes.
    await client.drop();
    await doc.atomic('Move', () => {
      graph().updateComponent(badgeId, 'transform', { x: 400, y: 340 });
    });
    gesture.end();
    await bridge.settle();

    // Nothing has touched either document since. Whatever they are doing now,
    // they are doing to each other.
    const frames = bridge.sent.length;
    const undo = doc.undo.undoStackLength;
    const revision = doc.getRevision();
    await bridge.settle();
    await bridge.settle();
    await bridge.settle();

    // QUIET: zero frames, zero undo entries, and a document that did not move.
    // Convergence is not quiet — an oscillation converges over and over.
    expect(bridge.sent.length).toBe(frames);
    expect(doc.undo.undoStackLength).toBe(undo);
    expect(doc.getRevision()).toBe(revision);
    expect(sync.pairings()[0]?.pendingClientOperations).toEqual([]);

    // EQUAL, and at the values the last hand on each element chose.
    expect(nodeAt('Hero').x).toBeCloseTo(client.position('fig-1').x, 3);
    expect(nodeAt('Hero').y).toBeCloseTo(client.position('fig-1').y, 3);
    expect(nodeAt('Badge').x).toBeCloseTo(client.position('fig-2').x, 3);
    expect(nodeAt('Badge').y).toBeCloseTo(client.position('fig-2').y, 3);
    expect(nodeAt('Hero')).toMatchObject({ x: expect.closeTo(140, 3), y: expect.closeTo(60, 3) });
    expect(nodeAt('Badge')).toMatchObject({ x: expect.closeTo(400, 3), y: expect.closeTo(340, 3) });
  });

  it('leaves one undo entry per gesture, not one per tick', async () => {
    const before = doc.undo.undoStackLength;

    for (let frame = 1; frame <= 20; frame += 1) {
      await client.dragLive('fig-1', frame * 11, 0);
      await bridge.settle();
    }
    await client.drop();
    await bridge.settle();

    // Twenty ticks in, one entry out. Undo is the surface a designer judges this
    // on: twenty presses to get past one movement would be worse than the jump
    // it replaced.
    expect(doc.undo.undoStackLength).toBe(before + 1);
  });

  it('does not send the same gesture back as news, however fast it is driven', async () => {
    /**
     * Frames Crystal ASKED the client to apply.
     *
     * Not every frame on the wire: a client report is answered with a
     * `file.applied`, so counting those would count the client's own ticks and
     * say nothing about whether anything came back as news.
     */
    const asks = (): number =>
      bridge.sent.filter(({ frame }) => (JSON.parse(frame) as { kind: string }).kind === 'file.write').length;
    const sentBefore = asks();

    // Sixty frames from the client alone. Every one of them is written into this
    // document and read back out of it on the next pass; the mirror and the
    // per-property tolerance are what stop that reading as a fresh edit.
    for (let frame = 1; frame <= 60; frame += 1) {
      await client.dragLive('fig-1', frame, frame);
      await bridge.settle();
    }
    await client.drop();
    await bridge.settle();

    // Crystal answers a one-sided gesture with almost nothing: the ticks are
    // applied here and there is nothing to tell the client, so the only frames
    // going back are the one that closes the gesture and whatever the pairing
    // itself needed. The bound is what makes this an assertion rather than an
    // observation — an echo leak would put a frame on the wire per tick.
    expect(asks() - sentBefore).toBeLessThan(5);
    expect(nodeAt('Hero')).toMatchObject({ x: expect.closeTo(60, 3), y: expect.closeTo(60, 3) });
  });
});
