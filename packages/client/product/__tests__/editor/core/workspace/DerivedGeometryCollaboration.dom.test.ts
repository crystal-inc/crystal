import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  buildTextDocFragment,
  createNode,
  textFragmentToPmJson,
} from '@repo/engine/nodes';
import { WorldTransformCache } from '@repo/engine/geometry';
import { DirtyTracker, FULL_DETAIL, SceneGeometrySystem } from '@repo/renderer';
import { setActiveTextLayoutMetricsProvider } from '@repo/renderer/text-metrics';
import type { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createStateProvider } from '@/features/editor/core/engine/stateProvider';
import { getDocumentPresence } from '@/features/editor/core/engine/presenceProvider';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import { creationPropertyMemory } from '@/features/editor/core/creation-property-memory/creationPropertyMemory';
import { TextStyleLiveEditSession } from '@/features/editor/core/workspace/projections/TextStyleLiveEditProjection';
import { interactionContext } from '../engine/_stateProviderInteractionDomFixtures';
// The existing sizing fixture is test-only; it does not belong on the renderer barrel.
import { FixtureTextLayoutMetricsProvider } from '../../../../../../renderer/__tests__/text-metrics/FixtureTextLayoutMetricsProvider';

const TEXT_ID = 'text';
const INITIAL_BOX = { width: 61, height: 19 };
const EDITED_BOX = { width: 153, height: 48 };
// Mirrors the private origin used by workspaceRealtimeClient at Y.applyUpdate.
// The received transaction's local=false is also checked below.
const REALTIME_REMOTE_ORIGIN = { kind: 'workspace-realtime-remote' };

function metricsFixture(): FixtureTextLayoutMetricsProvider {
  const provider = new FixtureTextLayoutMetricsProvider();
  provider.register(TEXT_ID, 0, {
    revision: 0,
    logicalSize: INITIAL_BOX,
    firstLine: { blockSize: 19, baselineFromTop: 15 },
  });
  provider.register(TEXT_ID, 1, {
    revision: 1,
    logicalSize: EDITED_BOX,
    firstLine: { blockSize: 48, baselineFromTop: 38 },
  });
  provider.register(TEXT_ID, 2, {
    revision: 2,
    logicalSize: INITIAL_BOX,
    firstLine: { blockSize: 19, baselineFromTop: 15 },
  });
  return provider;
}

function geometryView(doc: WorkspaceDoc) {
  const page = doc.getPages()[0]!;
  const state = createStateProvider({
    document: doc,
    getGraph: () => page.sceneGraph,
  });
  const presence = getDocumentPresence(doc, 'derived-geometry-proof');
  const context = interactionContext(
    state,
    page.sceneGraph,
    new WorldTransformCache(),
    presence,
  );
  const dirtyTracker = new DirtyTracker(state, presence);
  context.dirtyTracker = dirtyTracker;
  context.lodFlags = FULL_DETAIL;
  setCurrentLocalScene(context.localScene, presence);
  const metrics = metricsFixture();
  const system = new SceneGeometrySystem();
  system.init(context);

  return {
    page,
    state,
    presence,
    localScene: context.localScene,
    system,
    frame() {
      setActiveTextLayoutMetricsProvider(metrics);
      dirtyTracker.poll();
      system.update(dirtyTracker.flush());
    },
    destroy() {
      system.destroy();
      setCurrentLocalScene(null, presence);
    },
  };
}

function observePublications(doc: WorkspaceDoc) {
  const local: Uint8Array[] = [];
  const received: { readonly local: boolean; readonly origin: unknown }[] = [];
  const listener = (
    update: Uint8Array,
    origin: unknown,
    _ydoc: Y.Doc,
    transaction: Y.Transaction,
  ) => {
    if (transaction.local) local.push(update.slice());
    else received.push({ local: transaction.local, origin });
  };
  doc.ydoc.on('update', listener);
  return {
    local,
    received,
    stop: () => doc.ydoc.off('update', listener),
  };
}

afterEach(() => {
  setActiveTextLayoutMetricsProvider(null);
  creationPropertyMemory.resetAll();
  document.documentElement.style.removeProperty('--selection');
});

describe('derived geometry collaboration', () => {
  it('renders a received font edit locally without publishing the receiving peer’s derived geometry', async () => {
    document.documentElement.style.setProperty('--selection', '#0d99ff');
    const author = await WorkspaceTesting.open({
      workspaceId: `geometry-author-${crypto.randomUUID()}`,
    });
    let receiver: WorkspaceDoc | undefined;
    let authorView: ReturnType<typeof geometryView> | undefined;
    let receiverView: ReturnType<typeof geometryView> | undefined;
    let authorPublications: ReturnType<typeof observePublications> | undefined;
    let receiverPublications:
      | ReturnType<typeof observePublications>
      | undefined;
    let session: TextStyleLiveEditSession | undefined;
    try {
      const node = createNode('text', {
        transform: { x: 0, y: 0, ...INITIAL_BOX, rotation: 0 },
      });
      node.id = TEXT_ID;
      node.components.text!.autoResize = 'auto-width';
      node.components.text!.doc = buildTextDocFragment([
        {
          runs: [
            {
              text: 'MMWW',
              marks: [
                { type: 'fontSize', attrs: { value: 16, tokenRef: null } },
              ],
            },
          ],
        },
      ]);
      author.getPages()[0]!.sceneGraph.addNode(node);
      author.undo.stopCapturing();
      receiver = await WorkspaceTesting.openFromUpdate(
        { workspaceId: `geometry-receiver-${crypto.randomUUID()}` },
        Y.encodeStateAsUpdate(author.ydoc),
      );
      expect(Y.encodeStateAsUpdate(receiver.ydoc)).toEqual(
        Y.encodeStateAsUpdate(author.ydoc),
      );
      authorView = geometryView(author);
      receiverView = geometryView(receiver);

      // Measure and settle both seeded views before counting edit publications.
      for (const view of [authorView, receiverView]) {
        expect(view.state.canCommitDerivedGeometry?.()).toBe(true);
        view.frame();
        view.frame();
        expect(view.system.getDiagnostics()).toEqual([]);
        expect(
          view.page.sceneGraph.getNode(TEXT_ID)!.components.transform,
        ).toMatchObject(INITIAL_BOX);
        expect(view.localScene.isEmpty()).toBe(true);
      }
      authorPublications = observePublications(author);
      receiverPublications = observePublications(receiver);
      session = new TextStyleLiveEditSession({
        doc: author,
        pageId: authorView.page.id,
        localScene: authorView.localScene,
        presence: authorView.presence,
      });
      session.begin();
      session.preview({
        nodeIds: [TEXT_ID],
        scope: { kind: 'whole' },
        markName: 'fontSize',
        value: 40,
        tokenRef: null,
      });
      await session.commit('Edit font size');
      expect(authorPublications.local).toHaveLength(1);
      expect(receiverPublications.local).toHaveLength(0);
      expect(
        authorView.page.sceneGraph.getNode(TEXT_ID)!.components.transform,
      ).toMatchObject(INITIAL_BOX);

      // Deliver the actual semantic action before the author runs geometry.
      Y.applyUpdate(
        receiver.ydoc,
        authorPublications.local[0]!,
        REALTIME_REMOTE_ORIGIN,
      );
      expect(receiverPublications.received).toEqual([
        { local: false, origin: REALTIME_REMOTE_ORIGIN },
      ]);
      expect(
        textFragmentToPmJson(
          receiverView.page.sceneGraph.getNode(TEXT_ID)!.components.text!.doc,
        ),
      ).toMatchObject({
        content: [
          {
            content: [
              {
                text: 'MMWW',
                marks: expect.arrayContaining([
                  { type: 'fontSize', attrs: { value: 40, tokenRef: null } },
                ]),
              },
            ],
          },
        ],
      });
      receiverView.frame();
      expect(receiverView.system.getDiagnostics()).toEqual([]);
      expect(
        receiverView.localScene.getEffectiveNode(TEXT_ID)!.components.transform,
      ).toMatchObject(EDITED_BOX);
      expect(
        receiverPublications.local,
        'the receiving geometry frame must not create an outbound canonical Yjs update',
      ).toHaveLength(0);

      expect(
        receiverView.page.sceneGraph.getNode(TEXT_ID)!.components.transform,
      ).toMatchObject(INITIAL_BOX);
      expect(receiverView.localScene.isEmpty()).toBe(false);

      // Only the author owns the canonical repair. Its arrival retires B's
      // effective derived layer without publishing another receiving packet.
      authorView.frame();
      expect(authorPublications.local).toHaveLength(2);
      expect(
        authorView.page.sceneGraph.getNode(TEXT_ID)!.components.transform,
      ).toMatchObject(EDITED_BOX);
      Y.applyUpdate(
        receiver.ydoc,
        authorPublications.local[1]!,
        REALTIME_REMOTE_ORIGIN,
      );
      receiverView.frame();
      expect(
        receiverView.page.sceneGraph.getNode(TEXT_ID)!.components.transform,
      ).toMatchObject(EDITED_BOX);
      expect(
        receiverView.localScene.getEffectiveNode(TEXT_ID)!.components.transform,
      ).toMatchObject(EDITED_BOX);
      expect(receiverView.localScene.isEmpty()).toBe(true);
      expect(receiverPublications.local).toHaveLength(0);

      // Independent receiver appearance survives author Undo and its geometry.
      receiverView.page.sceneGraph.updateComponent(TEXT_ID, 'appearance', {
        opacity: 0.4,
      });
      expect(receiverPublications.local).toHaveLength(1);
      Y.applyUpdate(
        author.ydoc,
        receiverPublications.local[0]!,
        REALTIME_REMOTE_ORIGIN,
      );
      author.undo.undo();
      expect(authorPublications.local).toHaveLength(3);
      Y.applyUpdate(
        receiver.ydoc,
        authorPublications.local[2]!,
        REALTIME_REMOTE_ORIGIN,
      );
      receiverView.frame();
      expect(receiverPublications.local).toHaveLength(1);
      expect(
        receiverView.localScene.getEffectiveNode(TEXT_ID)!.components.transform,
      ).toMatchObject(INITIAL_BOX);
      authorView.frame();
      for (const update of authorPublications.local.slice(3))
        Y.applyUpdate(receiver.ydoc, update, REALTIME_REMOTE_ORIGIN);
      receiverView.frame();
      expect(receiverPublications.local).toHaveLength(1);
      for (const view of [authorView, receiverView]) {
        expect(
          view.page.sceneGraph.getNode(TEXT_ID)!.components.appearance.opacity,
        ).toBe(0.4);
        expect(
          view.localScene.getEffectiveNode(TEXT_ID)!.components.transform,
        ).toMatchObject(INITIAL_BOX);
      }
      expect(receiverView.localScene.isEmpty()).toBe(true);
    } finally {
      authorPublications?.stop();
      receiverPublications?.stop();
      session?.cancel();
      authorView?.destroy();
      receiverView?.destroy();
      await receiver?.destroy();
      await author.destroy();
    }
  });
});
