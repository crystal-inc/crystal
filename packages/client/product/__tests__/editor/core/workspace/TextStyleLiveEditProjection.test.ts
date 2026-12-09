import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { solidFill } from '@repo/paint';
import {
  DEFAULT_FLEX_LAYOUT,
  DEFAULT_FLEX_ITEM_LAYOUT,
  type FlexLayout,
} from '@repo/engine/layout';
import { SceneGeometryProjection } from '@repo/renderer';
import {
  applyMarkToYFragment,
  buildTextDocFragment,
  createNode,
  createInstanceNode,
  textFragmentToPmJson,
  type TextDocJson,
} from '@repo/engine/nodes';
import {
  LocalScene,
  isTextBodyCarrier,
  textBodyStoreFor,
} from '@repo/engine/scene';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  observeWorkspaceActions,
  type ProductActionEvent,
} from '@/features/editor/core/workspace/workspaceActionEvents';
import { TextStyleLiveEditSession } from '@/features/editor/core/workspace/projections/TextStyleLiveEditProjection';
import { getDocumentPresence } from '@/features/editor/core/engine/presenceProvider';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import {
  bindWorkspaceEditAuthority,
  createWorkspaceEditAuthority,
} from '@/features/editor/core/workspace/workspaceEditAuthority';
import { getWorkspaceCollaboration } from '@/features/editor/core/workspace/collaboration/documentPresence';

function markValue(doc: TextDocJson, markName: string): unknown {
  const pending: unknown[] = [doc];
  while (pending.length > 0) {
    const current = pending.pop();
    if (!current || typeof current !== 'object') continue;
    const record = current as Record<string, unknown>;
    const marks = record.marks;
    if (Array.isArray(marks)) {
      const mark = marks.find(
        (candidate) =>
          candidate !== null &&
          typeof candidate === 'object' &&
          (candidate as Record<string, unknown>).type === markName,
      ) as Record<string, unknown> | undefined;
      if (mark)
        return (mark.attrs as Record<string, unknown> | undefined)?.value;
    }
    const content = record.content;
    if (Array.isArray(content)) pending.push(...content);
  }
  return undefined;
}

function textWithMark(
  doc: TextDocJson,
  markName: string,
  value: unknown,
): string {
  let result = '';
  const pending: unknown[] = [doc];
  while (pending.length > 0) {
    const current = pending.shift();
    if (!current || typeof current !== 'object') continue;
    const record = current as Record<string, unknown>;
    const marks = Array.isArray(record.marks) ? record.marks : [];
    const matches = marks.some((candidate) => {
      if (!candidate || typeof candidate !== 'object') return false;
      const mark = candidate as Record<string, unknown>;
      return (
        mark.type === markName &&
        (mark.attrs as Record<string, unknown> | undefined)?.value === value
      );
    });
    if (matches && typeof record.text === 'string') result += record.text;
    if (Array.isArray(record.content)) pending.push(...record.content);
  }
  return result;
}

async function setup(options: { withFontSizeSource?: boolean } = {}) {
  const doc = await WorkspaceTesting.open({
    workspaceId: `text-style-preview-${crypto.randomUUID()}`,
  });
  const page = doc.getPages()[0]!;
  const node = createNode('text', {
    transform: { x: 0, y: 0, width: 200, height: 40, rotation: 0 },
  });
  node.id = 'text';
  node.components.text!.doc = buildTextDocFragment([
    {
      runs: [
        {
          text: 'Hello',
          marks: [
            {
              type: 'fontSize',
              attrs: { value: 16, tokenRef: null },
            },
          ],
        },
      ],
    },
  ]);
  if (options.withFontSizeSource) {
    node.components.valueSources = {
      sources: { 'text:fontSize': { source: '{type.body}' } },
    };
  }
  page.sceneGraph.addNode(node);
  doc.undo.stopCapturing();
  const localScene = new LocalScene(page.sceneGraph);
  const session = new TextStyleLiveEditSession({
    doc,
    pageId: page.id,
    localScene,
  });
  return { doc, page, localScene, session };
}

describe('TextStyleLiveEditSession', () => {
  it('keeps a font edit available when text measurement is deferred', async () => {
    const { doc, page, localScene } = await setup();
    const measureText = vi.fn((request: { revision: number }) => ({
      revision: request.revision,
      logicalSize: { width: 600, height: 60 },
      firstLine: { blockSize: 60, baselineFromTop: 48 },
    }));
    page.sceneGraph.updateComponent('text', 'text', {
      autoResize: 'auto-width',
      doc: buildTextDocFragment([
        { runs: [{ text: 'x'.repeat(5000), marks: [] }] },
      ]),
    });
    const session = new TextStyleLiveEditSession({
      doc,
      pageId: page.id,
      localScene,
      geometry: new SceneGeometryProjection({
        textLayoutMetrics: {
          internFont: () => 0,
          measureText,
        },
      }),
    });
    const before = Y.encodeStateAsUpdate(doc.ydoc);
    try {
      session.begin();
      expect(() =>
        session.preview({
          nodeIds: ['text'],
          scope: { kind: 'whole' },
          markName: 'fontSize',
          value: 24,
        }),
      ).not.toThrow();
      expect(
        markValue(
          textFragmentToPmJson(
            localScene.getEffectiveNode('text')!.components.text!.doc,
          ),
          'fontSize',
        ),
      ).toBe(24);
      expect(
        localScene.getEffectiveNode('text')!.components.transform,
      ).toMatchObject({ width: 200, height: 40 });
      expect(Y.encodeStateAsUpdate(doc.ydoc)).toEqual(before);
      expect(measureText).not.toHaveBeenCalled();
      await session.commit('Deferred font edit');
      expect(
        markValue(
          textFragmentToPmJson(
            page.sceneGraph.getNode('text')!.components.text!.doc,
          ),
          'fontSize',
        ),
      ).toBe(24);
      expect(localScene.isEmpty()).toBe(true);
    } finally {
      session.cancel();
      await doc.destroy();
    }
  });

  it('refreshes text preview layout when a sibling instance source changes on another page', async () => {
    const { doc, page, localScene } = await setup();
    const source = doc.getPage(doc.addPage('Components'))!.sceneGraph;
    source.addNode({
      ...createNode('frame', {
        componentSet: { defaultVariantId: 'text-variant', variantAxes: [] },
      }),
      id: 'text-set',
    });
    source.addNode(
      {
        ...createNode('frame', {
          transform: { x: 0, y: 0, width: 30, height: 20, rotation: 0 },
          componentVariant: { coordinates: {} },
        }),
        id: 'text-variant',
      },
      'text-set',
    );
    const parent = createNode('frame', {
      transform: { x: 500, y: 300, width: 240, height: 40, rotation: 0 },
      children: {
        clipContent: false,
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          direction: 'horizontal',
          sizing: { horizontal: 'hug', vertical: 'hug' },
          distribution: { mode: 'packed', gap: 10 },
          padding: { top: 0, right: 0, bottom: 0, left: 0 },
        },
      },
    });
    parent.id = 'text-parent';
    page.sceneGraph.addNode(parent);
    page.sceneGraph.moveNode('text', parent.id);
    page.sceneGraph.updateComponent('text', 'text', {
      autoResize: 'auto-width',
    });
    const instance = {
      ...createInstanceNode({
        componentSetId: 'text-set',
        variantId: 'text-variant',
        transform: { x: 210, y: 0, width: 30, height: 20, rotation: 0 },
      }),
      id: 'text-instance',
    };
    page.sceneGraph.addNode(instance, parent.id);
    const session = new TextStyleLiveEditSession({
      doc,
      pageId: page.id,
      localScene,
      geometry: new SceneGeometryProjection({
        textLayoutMetrics: {
          internFont: () => 0,
          measureText: (request) => ({
            revision: request.revision,
            logicalSize: { width: 320, height: 60 },
            firstLine: { blockSize: 60, baselineFromTop: 48 },
          }),
        },
      }),
    });
    try {
      session.begin();
      session.preview({
        nodeIds: ['text'],
        scope: { kind: 'whole' },
        markName: 'fontSize',
        value: 40,
      });
      expect(
        localScene.getEffectiveNode(parent.id)!.components.transform,
      ).toMatchObject({ width: 360, height: 60 });
      const revision = page.sceneGraph.getVersion();
      source.updateComponent('text-variant', 'transform', {
        width: 50,
        height: 80,
      });
      expect(page.sceneGraph.getVersion()).toBe(revision);
      expect(
        localScene.getEffectiveNode(parent.id)!.components.transform,
      ).toMatchObject({ width: 380, height: 80 });
      session.cancel();
      expect(localScene.isEmpty()).toBe(true);
    } finally {
      session.cancel();
      await doc.destroy();
    }
  });

  it('previews text intrinsic size and enclosing Auto Layout together without canonical writes', async () => {
    const { doc, page, localScene } = await setup();
    const graph = page.sceneGraph;
    const layout: FlexLayout = {
      ...DEFAULT_FLEX_LAYOUT,
      direction: 'horizontal',
      sizing: { horizontal: 'hug', vertical: 'hug' },
      distribution: { mode: 'packed', gap: 10 },
      padding: { top: 0, right: 0, bottom: 0, left: 0 },
    };
    const parent = createNode('frame', {
      transform: { x: 500, y: 300, width: 240, height: 40, rotation: 0 },
      children: { clipContent: false, flexLayout: layout },
    });
    parent.id = 'text-parent';
    const sibling = createNode('rect', {
      transform: { x: 210, y: 0, width: 30, height: 20, rotation: 0 },
      layoutChild: {
        ...DEFAULT_FLEX_ITEM_LAYOUT,
        sizing: { horizontal: 'fixed', vertical: 'fixed' },
      },
    });
    sibling.id = 'text-sibling';
    graph.addNode(parent);
    graph.moveNode('text', parent.id);
    graph.updateComponent('text', 'text', { autoResize: 'auto-width' });
    graph.addNode(sibling, parent.id);
    const presence = getDocumentPresence(doc, 'text-layout-preview');
    const published = vi.spyOn(presence, 'publishLocalScenePreview');
    const session = new TextStyleLiveEditSession({
      doc,
      pageId: page.id,
      localScene,
      presence,
      geometry: new SceneGeometryProjection({
        textLayoutMetrics: {
          internFont: () => 0,
          measureText: (request) => ({
            revision: request.revision,
            logicalSize: { width: 320, height: 60 },
            firstLine: { blockSize: 60, baselineFromTop: 48 },
          }),
        },
      }),
    });
    const before = Y.encodeStateAsUpdate(doc.ydoc);
    try {
      session.begin();
      session.preview({
        nodeIds: ['text'],
        scope: { kind: 'whole' },
        markName: 'fontSize',
        value: 40,
      });
      expect(
        localScene.getEffectiveNode('text')!.components.transform,
      ).toMatchObject({
        width: 320,
        height: 60,
      });
      expect(
        localScene.getEffectiveNode(parent.id)!.components.transform,
      ).toMatchObject({
        x: 500,
        y: 300,
        width: 360,
        height: 60,
      });
      expect(
        localScene.getEffectiveNode(sibling.id)!.components.transform.x,
      ).toBe(330);
      expect(Y.encodeStateAsUpdate(doc.ydoc)).toEqual(before);
      const authored = published.mock.calls.at(-1)?.[0];
      expect([...authored!.overrides.keys()]).toEqual(['text']);
      expect(authored!.overrides.get('text')?.transform).toBeUndefined();
      // A concurrent edit in the same layout must not be covered by a stale
      // derived transform from the previous preview sample.
      graph.updateComponent(sibling.id, 'transform', { width: 50 });
      const afterExternalEdit = Y.encodeStateAsUpdate(doc.ydoc);
      expect(
        localScene.getEffectiveNode(sibling.id)!.components.transform,
      ).toMatchObject({
        x: 330,
        width: 50,
      });
      expect(
        localScene.getEffectiveNode(parent.id)!.components.transform.width,
      ).toBe(380);
      session.cancel();
      expect(localScene.isEmpty()).toBe(true);
      expect(Y.encodeStateAsUpdate(doc.ydoc)).toEqual(afterExternalEdit);
    } finally {
      session.cancel();
      await doc.destroy();
    }
  });

  it('publishes whole-node font marks in one semantic transaction and one Undo without persisting base or geometry changes', async () => {
    const { doc, page, localScene } = await setup();
    try {
      page.sceneGraph.updateComponent('text', 'text', {
        doc: buildTextDocFragment([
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
        ]),
      });
      const fragment = page.sceneGraph.getNode('text')!.components.text!.doc;
      const transform = {
        ...page.sceneGraph.getNode('text')!.components.transform,
      };
      const { doc: _fragment, ...baseText } =
        page.sceneGraph.getNode('text')!.components.text!;
      const presence = getDocumentPresence(doc, 'whole-font-proof');
      presence.publishLocalViewState({
        pageId: page.id,
        cursor: null,
        selectedNodeIds: ['text'],
      });
      const session = new TextStyleLiveEditSession({
        doc,
        pageId: page.id,
        localScene,
        presence,
        gestureId: 'whole-font-action',
      });
      const before = Y.encodeStateAsUpdate(doc.ydoc);
      session.begin();
      for (const value of [28, 40]) {
        session.preview({
          nodeIds: ['text'],
          scope: { kind: 'whole' },
          markName: 'fontSize',
          value,
          tokenRef: null,
          detachValueSource: {
            nodeId: 'text',
            target: { kind: 'text', field: 'fontSize' },
          },
        });
        expect(
          markValue(
            textFragmentToPmJson(
              localScene.getEffectiveNode('text')!.components.text!.doc,
            ),
            'fontSize',
          ),
        ).toBe(value);
        expect(markValue(textFragmentToPmJson(fragment), 'fontSize')).toBe(16);
        expect(Y.encodeStateAsUpdate(doc.ydoc)).toEqual(before);
      }
      const peer = await WorkspaceTesting.openFromUpdate(
        { workspaceId: `text-proof-peer-${crypto.randomUUID()}` },
        Y.encodeStateAsUpdate(doc.ydoc),
      );
      try {
        peer
          .getPage(page.id)!
          .sceneGraph.updateComponent('text', 'appearance', { opacity: 0.3 });
        Y.applyUpdate(
          doc.ydoc,
          Y.encodeStateAsUpdate(peer.ydoc, Y.encodeStateVector(doc.ydoc)),
        );
      } finally {
        await peer.destroy();
      }
      doc.undo.stopCapturing();
      const history = doc.undo.undoStackLength;
      const actions: ProductActionEvent[] = [];
      const updates: unknown[] = [];
      const transactions: {
        readonly roots: readonly string[];
        readonly changedCanonicalFragment: boolean;
        readonly origin: unknown;
        readonly actionOrigin: unknown;
        readonly actionEventId: object | undefined;
        readonly fontSize: unknown;
      }[] = [];
      let activeAction: object | undefined;
      const stopActions = observeWorkspaceActions(doc, (event) => {
        actions.push(event);
        if (event.phase === 'started') activeAction = event.id;
      });
      const onUpdate = (_bytes: Uint8Array, origin: unknown) =>
        updates.push(origin);
      const afterTransaction = (transaction: Y.Transaction) => {
        if (!transaction.local || transaction.changedParentTypes.size === 0)
          return;
        transactions.push({
          roots: [...doc.ydoc.share]
            .flatMap(([name, root]) =>
              transaction.changedParentTypes.has(root) ? [name] : [],
            )
            .sort(),
          // The body document's update log rides the workspace transaction.
          changedCanonicalFragment: [
            ...transaction.changedParentTypes.keys(),
          ].some(
            (type) =>
              isTextBodyCarrier(type) &&
              Object.is(textBodyStoreFor(doc.ydoc).fragment(type), fragment),
          ),
          origin: transaction.origin,
          actionOrigin: doc.undo.history.peekUndo()?.origin,
          actionEventId: activeAction,
          fontSize: markValue(textFragmentToPmJson(fragment), 'fontSize'),
        });
      };
      doc.ydoc.on('update', onUpdate);
      doc.ydoc.on('afterTransaction', afterTransaction);
      try {
        await session.commit('Font size');
      } finally {
        stopActions();
        doc.ydoc.off('update', onUpdate);
        doc.ydoc.off('afterTransaction', afterTransaction);
      }
      expect(actions.map(({ label, phase }) => ({ label, phase }))).toEqual([
        { label: 'Font size', phase: 'started' },
        { label: 'Font size', phase: 'committed' },
      ]);
      expect(actions[1]?.id).toBe(actions[0]?.id);
      expect(updates).toEqual([doc]);
      expect(transactions).toHaveLength(1);
      expect(transactions[0]).toMatchObject({
        roots: ['pages'],
        changedCanonicalFragment: true,
        fontSize: 40,
      });
      expect(transactions[0]?.origin).toBe(doc);
      expect(transactions[0]?.actionOrigin).toBe(
        doc.undo.history.peekUndo()?.origin,
      );
      expect(transactions[0]?.actionEventId).toBe(actions[0]?.id);
      expect(doc.undo.history.peekUndo()?.origin).toMatchObject({
        kind: 'local',
        ownerId: 'client-product',
        label: 'Font size',
        actionId: expect.any(String),
      });
      expect(doc.undo.undoStackLength).toBe(history + 1);
      const { doc: committedFragment, ...committedBaseText } =
        page.sceneGraph.getNode('text')!.components.text!;
      expect(committedFragment).toBe(fragment);
      expect(committedBaseText).toEqual(baseText);
      expect(page.sceneGraph.getNode('text')!.components.transform).toEqual(
        transform,
      );
      doc.undo.undo();
      expect(markValue(textFragmentToPmJson(fragment), 'fontSize')).toBe(16);
      expect(
        page.sceneGraph.getNode('text')!.components.appearance.opacity,
      ).toBe(0.3);
      expect(doc.undo.undoStackLength).toBe(history);
    } finally {
      await doc.destroy();
    }
  });

  it('publishes the cloned text document and uses its preview ID for the semantic commit', async () => {
    const { doc, page, localScene } = await setup();
    const presence = getDocumentPresence(doc, 'text-properties');
    presence.publishLocalViewState({
      pageId: page.id,
      cursor: null,
      selectedNodeIds: ['text'],
    });
    const begin = vi.spyOn(presence, 'beginAuthoredCommit');
    const session = new TextStyleLiveEditSession({
      doc,
      pageId: page.id,
      localScene,
      presence,
      gestureId: 'font-scrub',
    });
    const before = Y.encodeStateVector(doc.ydoc);
    session.begin();
    session.preview({
      nodeIds: ['text'],
      scope: { kind: 'whole' },
      markName: 'fontSize',
      value: 24,
    });
    const gesture =
      getWorkspaceCollaboration(doc).getLocalState().views[0]?.gesture;
    expect(gesture?.id).toBe('font-scrub');
    expect(JSON.stringify(gesture?.overrides.text)).toContain('"value":24');
    expect(gesture?.overrides.text).not.toHaveProperty('transform');
    expect(Y.encodeStateVector(doc.ydoc)).toEqual(before);
    expect(
      markValue(
        textFragmentToPmJson(
          page.sceneGraph.getNode('text')!.components.text!.doc,
        ),
        'fontSize',
      ),
    ).toBe(16);
    await session.commit('Font size');
    expect(begin).toHaveBeenCalledExactlyOnceWith('font-scrub');
    expect(
      getWorkspaceCollaboration(doc).getLocalState().views[0]?.gesture,
    ).toBeUndefined();
    expect(
      markValue(
        textFragmentToPmJson(
          page.sceneGraph.getNode('text')!.components.text!.doc,
        ),
        'fontSize',
      ),
    ).toBe(24);
    await doc.destroy();
  });

  it('immediately releases its cloned text preview on authority loss while preserving a private owner', async () => {
    const { doc, page, localScene } = await setup();
    const presence = getDocumentPresence(doc, 'text-properties');
    presence.publishLocalViewState({
      pageId: page.id,
      cursor: null,
      selectedNodeIds: ['text'],
    });
    setCurrentLocalScene(localScene, presence);
    const authority = createWorkspaceEditAuthority({
      capabilities: { canView: true, canEdit: true },
      authorizationVersion: 'editable',
    });
    bindWorkspaceEditAuthority(doc, authority);
    const privateOwner = localScene.forOwner(Symbol('private-plugin'));
    privateOwner.overrideNode('text', { transform: { x: 900 } });
    const before = Y.encodeStateAsUpdate(doc.ydoc);
    const beforeUndo = doc.undo.undoStackLength;
    const session = new TextStyleLiveEditSession({
      doc,
      pageId: page.id,
      localScene,
      presence,
    });
    try {
      session.begin();
      session.preview({
        nodeIds: ['text'],
        scope: { kind: 'whole' },
        markName: 'fontSize',
        value: 24,
      });
      expect(
        markValue(
          textFragmentToPmJson(
            localScene.getEffectiveNode('text')!.components.text!.doc,
          ),
          'fontSize',
        ),
      ).toBe(24);
      expect(
        getWorkspaceCollaboration(doc).getLocalState().views[0]?.gesture,
      ).toBeDefined();
      authority.update({
        capabilities: { canView: true, canEdit: false },
        authorizationVersion: 'view-only',
      });
      expect(
        markValue(
          textFragmentToPmJson(
            localScene.getEffectiveNode('text')!.components.text!.doc,
          ),
          'fontSize',
        ),
      ).toBe(16);
      expect(localScene.getEffectiveNode('text')?.components.transform.x).toBe(
        900,
      );
      expect(localScene.isEmpty()).toBe(false);
      expect(
        getWorkspaceCollaboration(doc).getLocalState().views[0]?.gesture,
      ).toBeUndefined();
      expect(Y.encodeStateAsUpdate(doc.ydoc)).toEqual(before);
      expect(doc.undo.undoStackLength).toBe(beforeUndo);
      await session.commit('Retired font size');
      expect(Y.encodeStateAsUpdate(doc.ydoc)).toEqual(before);
      expect(doc.undo.undoStackLength).toBe(beforeUndo);
    } finally {
      session.cancel();
      privateOwner.clear();
      setCurrentLocalScene(null, presence);
      await doc.destroy();
    }
  });

  it.each(['view', 'authority'] as const)(
    'preserves frozen text-style settlement and private ownership when queued %s invalidation arrives',
    async (reason) => {
      const { doc, page, localScene } = await setup();
      const presence = getDocumentPresence(doc, 'text-properties');
      presence.publishLocalViewState({
        pageId: page.id,
        cursor: null,
        selectedNodeIds: ['text'],
      });
      setCurrentLocalScene(localScene, presence);
      const authority = createWorkspaceEditAuthority({
        capabilities: { canView: true, canEdit: true },
        authorizationVersion: 'editable',
      });
      bindWorkspaceEditAuthority(doc, authority);
      const privateOwner = localScene.forOwner(Symbol('private-plugin'));
      privateOwner.overrideNode('text', { transform: { x: 900 } });
      let unblock!: () => void;
      let started!: () => void;
      const blocker = new Promise<void>((resolve) => {
        unblock = resolve;
      });
      const entered = new Promise<void>((resolve) => {
        started = resolve;
      });
      // Queue both top-level operations before the first callback enters. Calling
      // a second logical action from inside an active action is deliberately rejected.
      const ahead = doc.atomic('Earlier action', async () => {
        started();
        await blocker;
      });
      const before = Y.encodeStateAsUpdate(doc.ydoc);
      const beforeUndo = doc.undo.undoStackLength;
      const session = new TextStyleLiveEditSession({
        doc,
        pageId: page.id,
        localScene,
        presence,
      });
      let committing: Promise<void> | undefined;
      try {
        session.begin();
        session.preview({
          nodeIds: ['text'],
          scope: { kind: 'whole' },
          markName: 'fontSize',
          value: 24,
        });
        committing = session.commit('Frozen font size');
        await entered;
        if (reason === 'authority')
          authority.update({
            capabilities: { canView: true, canEdit: false },
            authorizationVersion: 'view-only',
          });
        else presence.cancelLocalEdits();
        expect(
          markValue(
            textFragmentToPmJson(
              localScene.getEffectiveNode('text')!.components.text!.doc,
            ),
            'fontSize',
          ),
        ).toBe(24);
        expect(
          localScene.getEffectiveNode('text')?.components.transform.x,
        ).toBe(900);
        expect(Y.encodeStateAsUpdate(doc.ydoc)).toEqual(before);
        expect(doc.undo.undoStackLength).toBe(beforeUndo);
        unblock();
        const results = await Promise.allSettled([ahead, committing]);
        if (reason === 'authority') {
          const result = results[1]!;
          expect(result.status).toBe('rejected');
          if (result.status !== 'rejected')
            throw new Error('A denied queued commit unexpectedly succeeded');
          expect(String(result.reason)).toContain('read only');
        } else {
          expect(results.map((result) => result.status)).toEqual([
            'fulfilled',
            'fulfilled',
          ]);
        }
        expect(
          markValue(
            textFragmentToPmJson(
              page.sceneGraph.getNode('text')!.components.text!.doc,
            ),
            'fontSize',
          ),
        ).toBe(reason === 'authority' ? 16 : 24);
        expect(doc.undo.undoStackLength).toBe(
          beforeUndo + (reason === 'authority' ? 0 : 1),
        );
        if (reason === 'authority')
          expect(Y.encodeStateAsUpdate(doc.ydoc)).toEqual(before);
        expect(
          localScene.getEffectiveNode('text')?.components.transform.x,
        ).toBe(900);
        expect(localScene.isEmpty()).toBe(false);
        privateOwner.clear();
        expect(localScene.isEmpty()).toBe(true);
      } finally {
        unblock();
        await Promise.allSettled([ahead, ...(committing ? [committing] : [])]);
        session.cancel();
        privateOwner.clear();
        setCurrentLocalScene(null, presence);
        await doc.destroy();
      }
    },
  );

  it('previews a semantic mark on an owner-scoped cloned fragment without writing Yjs', async () => {
    const { doc, page, localScene, session } = await setup();
    const before = Y.encodeStateVector(doc.ydoc);

    session.begin();
    session.preview({
      nodeIds: ['text'],
      scope: { kind: 'whole' },
      markName: 'fontSize',
      value: 24,
    });

    expect(
      markValue(
        textFragmentToPmJson(
          localScene.getEffectiveNode('text')!.components.text!.doc,
        ),
        'fontSize',
      ),
    ).toBe(24);
    expect(
      markValue(
        textFragmentToPmJson(
          page.sceneGraph.getNode('text')!.components.text!.doc,
        ),
        'fontSize',
      ),
    ).toBe(16);
    expect(Y.encodeStateVector(doc.ydoc)).toEqual(before);

    session.cancel();
    expect(localScene.isEmpty()).toBe(true);
    await doc.destroy();
  });

  it('commits once against the latest canonical fragment and preserves a concurrent mark', async () => {
    const { doc, page, localScene, session } = await setup();
    const beforeUndo = doc.undo.undoStackLength;
    session.begin();
    session.preview({
      nodeIds: ['text'],
      scope: { kind: 'whole' },
      markName: 'fontSize',
      value: 24,
    });
    applyMarkToYFragment(
      page.sceneGraph.getNode('text')!.components.text!.doc,
      'fills',
      [solidFill({ r: 1, g: 0, b: 0, a: 1 })],
    );
    doc.undo.stopCapturing();

    await session.commit('Edit font size');

    const canonical = textFragmentToPmJson(
      page.sceneGraph.getNode('text')!.components.text!.doc,
    );
    expect(markValue(canonical, 'fontSize')).toBe(24);
    expect(markValue(canonical, 'fills')).toEqual([
      solidFill({ r: 1, g: 0, b: 0, a: 1 }),
    ]);
    expect(doc.undo.undoStackLength).toBe(beforeUndo + 1);
    expect(localScene.isEmpty()).toBe(true);
    await doc.destroy();
  });

  it('keeps a range attached to the same text across a concurrent insertion and commits the rebased range', async () => {
    const { doc, page, localScene, session } = await setup();
    const beforeUndo = doc.undo.undoStackLength;
    session.begin();
    session.preview({
      nodeIds: ['text'],
      scope: { kind: 'range', nodeId: 'text', range: { from: 2, to: 5 } },
      markName: 'fontSize',
      value: 24,
    });
    expect(
      textWithMark(
        textFragmentToPmJson(
          localScene.getEffectiveNode('text')!.components.text!.doc,
        ),
        'fontSize',
        24,
      ),
    ).toBe('ell');

    const canonicalFragment =
      page.sceneGraph.getNode('text')!.components.text!.doc;
    const paragraph = canonicalFragment.get(0) as Y.XmlElement;
    const text = paragraph.get(0) as Y.XmlText;
    text.insert(0, 'X');
    doc.undo.stopCapturing();

    expect(
      textWithMark(
        textFragmentToPmJson(
          localScene.getEffectiveNode('text')!.components.text!.doc,
        ),
        'fontSize',
        24,
      ),
    ).toBe('ell');

    await session.commit('Edit font size');

    const committed = textFragmentToPmJson(
      page.sceneGraph.getNode('text')!.components.text!.doc,
    );
    expect(textWithMark(committed, 'fontSize', 24)).toBe('ell');
    expect(doc.undo.undoStackLength).toBe(beforeUndo + 1);
    await doc.destroy();
  });

  it('drops the complete preview and rejects commit when the target is deleted', async () => {
    const { doc, page, localScene, session } = await setup();
    session.begin();
    session.preview({
      nodeIds: ['text'],
      scope: { kind: 'whole' },
      markName: 'fontSize',
      value: 24,
    });

    page.sceneGraph.removeNode('text');

    expect(localScene.isEmpty()).toBe(true);
    expect(() => session.commit('Edit font size')).toThrow(
      'Text style live-edit target changed',
    );
    expect(localScene.isEmpty()).toBe(true);
    await doc.destroy();
  });

  it('previews and commits value-source detachment with the text mark as one action', async () => {
    const { doc, page, localScene, session } = await setup({
      withFontSizeSource: true,
    });
    doc.undo.stopCapturing();
    const beforeUndo = doc.undo.undoStackLength;

    session.begin();
    session.preview({
      nodeIds: ['text'],
      scope: { kind: 'whole' },
      markName: 'fontSize',
      value: 24,
      detachValueSource: {
        nodeId: 'text',
        target: { kind: 'text', field: 'fontSize' },
      },
    });

    expect(
      localScene.getEffectiveNode('text')!.components.valueSources!.sources[
        'text:fontSize'
      ],
    ).toBeUndefined();
    expect(
      page.sceneGraph.getNode('text')!.components.valueSources?.sources[
        'text:fontSize'
      ],
    ).toBeDefined();

    await session.commit('Edit font size');

    expect(
      page.sceneGraph.getNode('text')!.components.valueSources?.sources[
        'text:fontSize'
      ],
    ).toBeUndefined();
    expect(doc.undo.undoStackLength).toBe(beforeUndo + 1);
    await doc.destroy();
  });
});
