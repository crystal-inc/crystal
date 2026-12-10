import { expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { sha256 } from '@repo/shared';
import { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createNode } from '@repo/engine/nodes';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';
import { createWorkspaceHeadController } from '@/features/editor/core/workspace/workspaceHead';
import {
  createWorkspaceRealtimeClient,
  type WorkspaceRealtimeSocket,
} from '@/features/editor/core/workspace/workspaceRealtimeClient';
import { subscribeWorkspaceCanonicalActivity } from '@/features/editor/core/workspace/workspaceCanonicalActivity';
import { createAgentCanvasActivityStore } from '@/features/agent/application/agentCanvasActivity';
import { mountAgentCanvasPresentation } from '@/features/agent/ui/agentCanvasPresentation';
import {
  captureAgentCanvasGeometry,
  createAgentCanvasGeometrySource,
  readAgentCanvasGeometry,
  readAgentCanvasFrameIds,
  readAgentCanvasRootIds,
} from '@/features/agent/ui/agentCanvasGeometry';
import type { CanvasAnimationInstance, SceneReveal } from '@repo/renderer';
import { captureScenePresentation } from '@/features/agent/ui/scene-presentation/captureScenePresentation';

import type { LocalAgentUpdate } from '@/platform';
import { attachLocalAgentDocument } from '@/features/agent/local/localAgentDocumentBridge';
import { fakeLocalAgentHost } from './local/_fakeLocalAgentHost';

class Socket implements WorkspaceRealtimeSocket {
  readyState = 0;
  private listeners = new Map<string, Set<(event: never) => void>>();
  addEventListener(type: string, listener: (event: never) => void) {
    const listeners = this.listeners.get(type) ?? new Set();
    listeners.add(listener);
    this.listeners.set(type, listeners);
  }
  removeEventListener(type: string, listener: (event: never) => void) {
    this.listeners.get(type)?.delete(listener);
  }
  send(_value: string) {}
  close() {
    this.readyState = 3;
  }
  dispatch(type: string, value: unknown) {
    for (const listener of this.listeners.get(type) ?? [])
      listener(value as never);
  }
  message(value: unknown) {
    this.dispatch('message', { data: JSON.stringify(value) });
  }
}

it.each([
  ['Hosted Yjs', 1, false],
  ['Hosted Yjs', 2, false],
  ['Hosted Yjs', 3, false],
  ['Hosted Yjs', 4, false],
  ['Hosted Yjs', 8, false],
  ['On-device', 3, false],
  ['On-device', 8, true],
] as const)(
  '%s reveals %i content blocks after background growth (early receipt: %s)',
  async (transport, count, earlyReceipt) => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'section-reveal-realtime',
    });
    const page = doc.getPages()[0]!;
    page.sceneGraph.addNode({
      ...createNode('frame', {
        transform: { width: 640, height: 240 },
        fills: { fills: [] },
      }),
      id: 'landing',
    });
    page.sceneGraph.addNode(
      {
        ...createNode('frame', { transform: { width: 640, height: 240 } }),
        id: 'hero',
      },
      'landing',
    );
    if (count === 8)
      for (let index = 0; index < 6; index++)
        page.sceneGraph.addNode(
          {
            ...createNode('rect', {
              transform: { x: index * 16, y: 0, width: 12, height: 12 },
            }),
            id: `existing-${index}`,
          },
          'hero',
        );
    const view = createPageCanvasSession(
      doc,
      page,
      {
        viewId: 'test',
        paneId: 'main',
        resource: { kind: 'canvas', key: 'test' },
      },
      () => true,
    );
    const peer = await WorkspaceDoc.createEphemeralFromSnapshot(
      doc.captureSnapshot(),
    );
    const peerGraph = peer.getPages()[0]!.sceneGraph;
    const vector = Y.encodeStateVector(peer.ydoc);
    peer.ydoc.transact(() => {
      if (count === 8)
        for (let index = 0; index < 6; index++)
          peerGraph.updateComponent(`existing-${index}`, 'transform', {
            y: 12,
          });
      peerGraph.updateComponent('landing', 'transform', { height: 560 });
      peerGraph.addNode(
        {
          ...createNode('frame', {
            transform: { x: 0, y: 240, width: 640, height: 320 },
          }),
          id: 'section',
        },
        'landing',
      );
      peerGraph.addNode(
        {
          ...createNode('rect', {
            transform: { x: 32, y: 32, width: 160, height: 48 },
          }),
          id: 'content',
        },
        'section',
      );
    }, 'agent');
    const contentIds = ['content'];
    for (let index = 1; index < count; index++) {
      const id = `content-${index}`;
      contentIds.push(id);
      peerGraph.addNode(
        {
          ...createNode('rect', {
            transform: { x: 32, y: 32 + index * 64, width: 160, height: 48 },
          }),
          id,
        },
        'section',
      );
    }
    const bytes = Y.encodeStateAsUpdate(peer.ydoc, vector);
    await peer.destroy();
    const store = createAgentCanvasActivityStore();
    store.ready('agent');
    const socket = new Socket();
    const head = createWorkspaceHeadController(doc.id);
    const initialHash = `sha256:${'a'.repeat(64)}`;
    let closeDocument: () => Promise<void>;
    let receiveLocal: ((update: LocalAgentUpdate) => void) | undefined;
    if (transport === 'On-device') {
      const { host } = fakeLocalAgentHost(doc.id);
      await new Promise<void>((resolve) => {
        closeDocument = attachLocalAgentDocument(
          doc,
          {
            ...host,
            subscribeAgentUpdates(listener) {
              receiveLocal = listener;
              return () => {
                receiveLocal = undefined;
              };
            },
          },
          {
            onStatus: (status) => {
              if (status === 'in-sync') resolve();
            },
          },
        );
      });
    } else {
      const client = createWorkspaceRealtimeClient({
        document: doc,
        endpoint: 'wss://crystal.test/realtime/workspace',
        webSocketProtocols: ['crystal-workspace-v2', 'proof'],
        head,
        webSocketFactory: () => socket,
        createUpdateId: () => 'local-1',
        scheduleReconnect: () => () => {},
      });
      closeDocument = () => client.dispose();
      const started = client.start();
      socket.readyState = 1;
      socket.dispatch('open', {});
      const initialVector = Y.encodeStateVector(doc.ydoc);
      socket.message({
        kind: 'accepted',
        documentId: doc.id,
        access: 'editor',
        generation: 1,
        currentServerSeq: 0,
        stateHash: initialHash,
        snapshotUpdateDigest: `sha256:${sha256(Y.encodeStateAsUpdate(doc.ydoc))}`,
        stateVector: Buffer.from(initialVector).toString('base64'),
        sync: Buffer.from(
          Y.encodeStateAsUpdate(doc.ydoc, initialVector),
        ).toString('base64'),
      });
      await started;
    }
    vi.useFakeTimers({
      toFake: [
        'requestAnimationFrame',
        'cancelAnimationFrame',
        'performance',
        'setTimeout',
        'clearTimeout',
      ],
    });
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
    }));
    const root = document.createElement('div');
    document.body.append(root);
    let paint: readonly SceneReveal[] = [];
    let paintSamples = 0;
    let instances: readonly CanvasAnimationInstance[] = [];
    const animationPort = {
      acquire: () => ({
        set: (value: readonly CanvasAnimationInstance[]) => {
          instances = value;
        },
        dispose: () => {
          instances = [];
        },
      }),
    };
    const outlines = () =>
      instances
        .filter((item) => item.clipId === 'outline')
        .map((item) =>
          item.placement.kind === 'world'
            ? item.placement.quad
                .reduce<string[]>(
                  (points, n, index, quad) =>
                    index % 2 ? points : [...points, `${n},${quad[index + 1]}`],
                  [],
                )
                .join(' ')
            : '',
        );
    let canonicalApplied = false;
    const off = subscribeWorkspaceCanonicalActivity(
      doc,
      (event) => {
        if (event.phase === 'applied') {
          canonicalApplied = true;
          const editedFirst = (a: string, b: string) =>
            Number(b.startsWith('existing-')) -
            Number(a.startsWith('existing-'));
          store.applied(
            count === 8
              ? {
                  ...event,
                  nodeIds: [...event.nodeIds].sort(editedFirst),
                  targets:
                    event.targets &&
                    [...event.targets].sort((a, b) =>
                      editedFirst(a.nodeId, b.nodeId),
                    ),
                }
              : event,
          );
        }
      },
      'after-presentation',
    );
    const registryCapture = vi.spyOn(doc.componentRegistry, 'captureReader');
    const readPresentation = vi.fn();
    const geometry = createAgentCanvasGeometrySource(view.session);
    const dispose = mountAgentCanvasPresentation(root, {
      getAnimationPort: () => animationPort,
      getTints: () => [0x123456ff, 0xdcecffff, 0xf3f7ffff],
      getWorkingIndicator: () => null,
      setWorkingFrames: () => {},
      store,
      getGeometry: geometry.read,
      captureGeometry: () => captureAgentCanvasGeometry(view.session),
      captureChanges: (isGrowing, oldGeometry) => {
        const read = captureScenePresentation(
          view.session,
          isGrowing,
          oldGeometry,
          geometry.read,
        );
        return (ids) => {
          readPresentation(ids);
          return read(ids);
        };
      },
      getAncestorIds: (id) =>
        page.sceneGraph.getAncestors(id).map((node) => node.id),
      setReveals: (value) => {
        paintSamples++;
        paint = value;
      },
      getRootIds: () => readAgentCanvasRootIds(view.session),
      getFrameIds: (ids) => readAgentCanvasFrameIds(view.session, ids),
      getPageId: () => page.id,
      subscribeGeometry: geometry.subscribeInvalidation,
      subscribeCanonical: (listener) =>
        subscribeWorkspaceCanonicalActivity(doc, listener),
    });
    const stateHash = `sha256:${sha256(`${initialHash}\0sha256:${sha256(bytes)}`)}`;
    const receipt = {
      generation: transport === 'On-device' ? 0 : 1,
      serverSequence: 1,
      stateHash,
    };
    const author = {
      kind: 'agent' as const,
      runId: 'turn-1',
      onBehalfOf: 'user-1',
    };
    const commit = () =>
      store.receive(
        'agent',
        {
          seq: 1,
          turnId: 'turn-1',
          sessionPath: [],
          createdAt: '2026-10-15T00:00:00Z',
          payload: {
            kind: 'canvas.activity',
            activityId: 'insert-section',
            phase: 'committed',
            operation: 'edit',
            pageId: page.id,
            nodeIds: ['landing', 'section', ...contentIds],
            createdIds: ['section', ...contentIds],
            removedIds: [],
            receipt,
          },
        },
        'live',
      );
    try {
      if (earlyReceipt) commit();
      if (transport === 'On-device') {
        expect(receiveLocal).toBeDefined();
        receiveLocal!({
          kind: 'update',
          documentId: doc.id,
          update: bytes,
          commit: { ...receipt, author },
        });
      } else {
        socket.message({
          kind: 'headAdvanced',
          documentId: doc.id,
          generation: receipt.generation,
          serverSeq: receipt.serverSequence,
          stateHash,
          updateId: 'server-1',
          update: Buffer.from(bytes).toString('base64'),
          author,
        });
      }
      if (!earlyReceipt) commit();
      // Larger canonical writes integrate over several tasks. Stop at the
      // receipt so the first-paint assertions still see the start of growth.
      for (let elapsed = 0; !canonicalApplied && elapsed < 100; elapsed++)
        await vi.advanceTimersByTimeAsync(1);
      expect(canonicalApplied).toBe(true);
      for (const id of contentIds)
        expect(page.sceneGraph.getNode(id)).toBeDefined();
      expect(
        page.sceneGraph.getNode('landing')!.components.transform.height,
      ).toBe(560);
      expect(paint).toHaveLength(2 + count);
      expect(paint.find((item) => item.nodeId === 'landing')!.clip).toBeCloseTo(
        240 / 560,
      );
      expect(paint.find((item) => item.nodeId === 'content')!.opacity).toBe(0);
      expect(paint.some((item) => item.nodeId === 'hero')).toBe(false);
      expect(registryCapture).toHaveBeenCalledTimes(1);
      expect(readPresentation).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(150);
      expect(readPresentation).toHaveBeenCalledTimes(1);
      expect(paint[0]!.clip).toBeGreaterThan(0);
      expect(paint[0]!.clip).toBeLessThan(1);
      expect(paint.find((item) => item.nodeId === 'content')!.opacity).toBe(0);
      const sectionOutline = outlines().find((points) =>
        points?.startsWith('0,240 640,240 '),
      );
      expect(sectionOutline).toBeDefined();
      const bottom = Number(sectionOutline!.split(' ')[2]!.split(',')[1]);
      expect(bottom).toBeGreaterThan(240);
      expect(bottom).toBeLessThan(560);
      const hasOutline = (id: string) => {
        const quad = readAgentCanvasGeometry(view.session, id)!;
        const points = quad.map((point) => `${point.x},${point.y}`).join(' ');
        return outlines().includes(points);
      };
      vi.advanceTimersByTime(350);
      expect(hasOutline('content')).toBe(true);
      const sequential = count >= 3 && count <= 4;
      if (sequential) {
        expect(paint.find((item) => item.nodeId === 'content')).toBeUndefined();
        expect(paint.find((item) => item.nodeId === 'content-1')!.opacity).toBe(
          0,
        );
        expect(paint.find((item) => item.nodeId === 'content-2')!.opacity).toBe(
          0,
        );
        vi.advanceTimersByTime(800);
        const samplesDuringHold = paintSamples;
        vi.advanceTimersByTime(800);
        expect(paintSamples).toBe(samplesDuringHold);
        vi.advanceTimersByTime(300);
        expect(
          paint.find((item) => item.nodeId === 'content-1')!.opacity,
        ).toBeGreaterThan(0);
        expect(hasOutline('content-1')).toBe(true);
        expect(paint.find((item) => item.nodeId === 'content-2')!.opacity).toBe(
          0,
        );
        vi.advanceTimersByTime(2100);
        for (let index = 2; index < count; index++) {
          expect(hasOutline(contentIds[index]!)).toBe(true);
          if (index < count - 1) vi.advanceTimersByTime(2000);
        }
      } else {
        // All content, including oversized groups, is ready after the same growth barrier.
        for (const id of contentIds) {
          expect(paint.find((item) => item.nodeId === id)).toBeUndefined();
        }
      }
      expect(paint).toEqual([]);
      // Simultaneous chrome retains the existing six-outline capacity.
      expect(outlines()).toHaveLength(sequential ? 1 : Math.min(6, 2 + count));
    } finally {
      registryCapture.mockRestore();
      dispose();
      off();
      store.dispose();
      root.remove();
      vi.useRealTimers();
      vi.unstubAllGlobals();
      await closeDocument!();
      view.close();
      await doc.destroy();
    }
  },
);
