import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { parseTokenId, type TokenValue } from '@repo/engine/tokens';
import { createNode } from '@repo/engine/nodes';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import { LocalScene, type LocalSceneChange } from '@repo/engine/scene';
import { uniformValue } from '@repo/shared';
import { getDocumentPresence } from '@/features/editor/core/engine/presenceProvider';
import { getWorkspaceCollaboration } from '@/features/editor/core/workspace/collaboration/documentPresence';
import {
  bindWorkspaceEditAuthority,
  createWorkspaceEditAuthority,
} from '@/features/editor/core/workspace/workspaceEditAuthority';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  observeWorkspaceActions,
  type ProductActionEvent,
} from '@/features/editor/core/workspace/workspaceActionEvents';
import {
  TokenLiveEditSession,
  type TokenDependentProjection,
} from '@/features/editor/core/workspace/projections/TokenLiveEditProjection';

async function setup() {
  const doc = await WorkspaceTesting.open({
    workspaceId: `token-preview-${crypto.randomUUID()}`,
  });
  const id = parseTokenId('var-spacing');
  doc.tokenStore.addSet({ id: 'tokens', name: 'Tokens', tokens: {} });
  doc.tokenStore.setToken('tokens', id, {
    id,
    setId: 'tokens',
    path: 'spacing',
    name: 'spacing',
    type: 'number',
    value: { type: 'number', source: '4' },
    description: 'canonical',
  });
  doc.undo.stopCapturing();
  const dependents: TokenDependentProjection = {
    preview: vi.fn(),
    commit: vi.fn(),
    release: vi.fn(),
  };
  const session = new TokenLiveEditSession({ doc, dependents });
  return { doc, id, dependents, session };
}

const numberValue = (source: string): TokenValue => ({
  type: 'number',
  source,
});

describe('TokenLiveEditSession', () => {
  it('commits an off-page token and its materialization as exactly two Yjs updates under one action and Undo', async () => {
    const { doc, id } = await setup();
    try {
      doc.tokenStore.setTokenSetStatus('tokens', 'enabled');
      const originPage = doc.getPages()[0]!;
      const dependentPage = doc.getPage(doc.addPage('Dependent page'))!;
      const node = createNode('rect', {
        transform: { x: 0, y: 0, width: 4, height: 10, rotation: 0 },
        valueSources: {
          sources: { 'transform:width': { source: '{spacing}' } },
        },
      });
      node.id = 'dependent';
      dependentPage.sceneGraph.addNode(node);
      const presence = getDocumentPresence(doc, 'global-update-proof');
      presence.publishLocalViewState({
        pageId: originPage.id,
        cursor: null,
        selectedNodeIds: [],
      });
      const session = new TokenLiveEditSession({
        doc,
        presence,
        gestureId: 'one-global-action',
      });
      session.begin();
      for (const source of ['140', '180'])
        session.preview({
          tokenId: id,
          expectedLocation: { setId: 'tokens', path: 'spacing' },
          changes: { value: numberValue(source) },
        });

      const peer = await WorkspaceTesting.openFromUpdate(
        { workspaceId: `update-proof-peer-${crypto.randomUUID()}` },
        Y.encodeStateAsUpdate(doc.ydoc),
      );
      try {
        peer
          .getPage(dependentPage.id)!
          .sceneGraph.updateComponent(node.id, 'appearance', { opacity: 0.3 });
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
      const updates: {
        readonly bytes: Uint8Array;
        readonly origin: unknown;
      }[] = [];
      const transactions: {
        readonly roots: readonly string[];
        readonly origin: unknown;
        readonly actionOrigin: unknown;
        readonly actionEventId: object | undefined;
        readonly tokenValue: TokenValue | undefined;
        readonly width: number | undefined;
      }[] = [];
      let activeAction: object | undefined;
      const unobserveActions = observeWorkspaceActions(doc, (event) => {
        actions.push(event);
        if (event.phase === 'started') activeAction = event.id;
      });
      const onUpdate = (bytes: Uint8Array, origin: unknown) =>
        updates.push({ bytes: bytes.slice(), origin });
      const afterTransaction = (transaction: Y.Transaction) => {
        if (!transaction.local || transaction.changedParentTypes.size === 0)
          return;
        transactions.push({
          roots: [...doc.ydoc.share]
            .flatMap(([name, root]) =>
              transaction.changedParentTypes.has(root) ? [name] : [],
            )
            .sort(),
          origin: transaction.origin,
          actionOrigin: doc.undo.history.peekUndo()?.origin,
          actionEventId: activeAction,
          tokenValue: doc.tokenStore.getToken(id)?.value,
          width: dependentPage.sceneGraph.getNode(node.id)?.components.transform
            .width,
        });
      };
      doc.ydoc.on('update', onUpdate);
      doc.ydoc.on('afterTransaction', afterTransaction);
      try {
        await session.commit('Edit global token');
      } finally {
        unobserveActions();
        doc.ydoc.off('update', onUpdate);
        doc.ydoc.off('afterTransaction', afterTransaction);
      }

      expect(actions.map(({ label, phase }) => ({ label, phase }))).toEqual([
        { label: 'Edit global token', phase: 'started' },
        { label: 'Edit global token', phase: 'committed' },
      ]);
      expect(actions[1]?.id).toBe(actions[0]?.id);
      expect(updates).toHaveLength(2);
      expect(
        transactions.map(({ roots, tokenValue, width }) => ({
          roots,
          tokenValue,
          width,
        })),
      ).toEqual([
        // A token is a flat record: its value write lands in the `tokens` root.
        { roots: ['tokens'], tokenValue: numberValue('180'), width: 4 },
        { roots: ['pages'], tokenValue: numberValue('180'), width: 180 },
      ]);
      const actionOrigin = doc.undo.history.peekUndo()?.origin;
      expect(actionOrigin).toMatchObject({
        kind: 'local',
        ownerId: 'client-product',
        label: 'Edit global token',
        actionId: expect.any(String),
      });
      for (const transaction of transactions) {
        expect(transaction.origin).toBe(doc);
        expect(transaction.actionOrigin).toBe(actionOrigin);
        expect(transaction.actionEventId).toBe(actions[0]?.id);
      }
      for (const update of updates) expect(update.origin).toBe(doc);
      expect(doc.undo.undoStackLength).toBe(history + 1);
      expect(doc.undo.peekUndoLabel()).toBe('Edit global token');
      doc.undo.undo();
      expect(doc.tokenStore.getToken(id)?.value).toEqual(numberValue('4'));
      expect(
        dependentPage.sceneGraph.getNode(node.id)?.components.transform.width,
      ).toBe(4);
      expect(
        dependentPage.sceneGraph.getNode(node.id)?.components.appearance
          .opacity,
      ).toBe(0.3);
      expect(doc.undo.undoStackLength).toBe(history);
    } finally {
      await doc.destroy();
    }
  });

  it('publishes two addressed pages without an active scene and rebases against canonical peer changes', async () => {
    const { doc, id } = await setup();
    doc.tokenStore.setTokenSetStatus('tokens', 'enabled');
    const dependencyId = parseTokenId('var-base');
    doc.tokenStore.setToken('tokens', dependencyId, {
      id: dependencyId,
      setId: 'tokens',
      path: 'base',
      name: 'base',
      type: 'number',
      value: numberValue('2'),
    });
    const first = doc.getPages()[0]!;
    const second = doc.getPage(doc.addPage('Second'))!;
    for (const page of [first, second]) {
      const node = createNode('rect', {
        valueSources: {
          sources: { 'transform:width': { source: '{spacing}' } },
        },
      });
      node.id = 'dependent';
      page.sceneGraph.addNode(node);
    }
    const privateOwner = doc.tokenStore
      .getPreviewStore()
      .forOwner(Symbol('private'));
    privateOwner.set({
      ...doc.tokenStore.getToken(dependencyId)!,
      value: numberValue('100'),
    });
    const presence = getDocumentPresence(doc, 'tokens-global');
    presence.publishLocalViewState({
      pageId: first.id,
      cursor: null,
      selectedNodeIds: [],
    });
    const session = new TokenLiveEditSession({
      doc,
      presence,
      gestureId: 'global',
    });
    const before = Y.encodeStateAsUpdate(doc.ydoc);
    const history = doc.undo.undoStackLength;
    session.begin();
    for (const multiplier of [3, 4]) {
      session.preview({
        tokenId: id,
        expectedLocation: { setId: 'tokens', path: 'spacing' },
        changes: { value: numberValue(`{base} * ${multiplier}`) },
      });
      const gesture =
        getWorkspaceCollaboration(doc).getLocalState().views[0]?.gesture;
      expect(gesture?.id).toBe('global');
      expect(gesture?.pageScenes?.map(({ pageId }) => pageId).sort()).toEqual(
        [first.id, second.id].sort(),
      );
      for (const frame of gesture?.pageScenes ?? [])
        expect(frame.scene.overrides?.dependent).toMatchObject({
          transform: { width: 2 * multiplier },
        });
      expect(Y.encodeStateAsUpdate(doc.ydoc)).toEqual(before);
      expect(doc.undo.undoStackLength).toBe(history);
    }
    const peer = await WorkspaceTesting.openFromUpdate(
      { workspaceId: `token-peer-${crypto.randomUUID()}` },
      Y.encodeStateAsUpdate(doc.ydoc),
    );
    await peer.atomic('Peer edit', () => {
      peer.tokenStore.setToken('tokens', dependencyId, {
        ...peer.tokenStore.getToken(dependencyId)!,
        value: numberValue('5'),
      });
      peer
        .getPage(second.id)!
        .sceneGraph.updateComponent('dependent', 'appearance', {
          opacity: 0.3,
        });
    });
    doc.undo.stopCapturing();
    Y.applyUpdate(
      doc.ydoc,
      Y.encodeStateAsUpdate(peer.ydoc, Y.encodeStateVector(doc.ydoc)),
    );
    await peer.destroy();
    expect(doc.undo.undoStackLength).toBe(history);
    const rebased =
      getWorkspaceCollaboration(doc).getLocalState().views[0]?.gesture;
    for (const frame of rebased?.pageScenes ?? [])
      expect(frame.scene.overrides?.dependent).toMatchObject({
        transform: { width: 20 },
      });
    await session.commit('Edit global token');
    expect(doc.undo.undoStackLength).toBe(history + 1);
    for (const page of [first, second])
      expect(
        page.sceneGraph.getNode('dependent')?.components.transform.width,
      ).toBe(20);
    doc.undo.undo();
    expect(doc.tokenStore.getToken(dependencyId)?.value).toEqual(
      numberValue('5'),
    );
    expect(
      second.sceneGraph.getNode('dependent')?.components.appearance?.opacity,
    ).toBe(0.3);
    expect(doc.tokenStore.getPreviewStore().hasPreviews()).toBe(true);
    privateOwner.clear();
    await doc.destroy();
  });

  it('publishes offscreen Hug and sibling geometry over canonical topology and clears only its own overlays', async () => {
    const { doc, id } = await setup();
    doc.tokenStore.setTokenSetStatus('tokens', 'enabled');
    const page = doc.getPage(doc.addPage('Layout'))!;
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 24, height: 10, rotation: 0 },
      children: {
        clipContent: false,
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          direction: 'horizontal',
          sizing: { horizontal: 'hug', vertical: 'hug' },
          distribution: { mode: 'packed', gap: 4 },
          padding: { top: 0, right: 0, bottom: 0, left: 0 },
        },
      },
    });
    frame.id = 'frame';
    page.sceneGraph.addNode(frame);
    const first = createNode('rect', {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
      valueSources: { sources: { 'transform:width': { source: '{spacing}' } } },
    });
    first.id = 'first';
    const second = createNode('rect', {
      transform: { x: 14, y: 0, width: 10, height: 10, rotation: 0 },
    });
    second.id = 'second';
    page.sceneGraph.addNode(first, frame.id);
    page.sceneGraph.addNode(second, frame.id);
    const local = new LocalScene(page.sceneGraph);
    const privateOverlay = local.forOwner(Symbol('private-layout'));
    privateOverlay.overrideNode('first', { transform: { height: 900 } });
    const presence = getDocumentPresence(doc, 'layout-token');
    presence.publishLocalViewState({
      pageId: doc.getPages()[0]!.id,
      cursor: null,
      selectedNodeIds: [],
    });
    const session = new TokenLiveEditSession({
      doc,
      localScene: local,
      pageId: page.id,
      presence,
    });
    const before = Y.encodeStateAsUpdate(doc.ydoc);
    session.begin();
    for (const width of [8, 12]) {
      session.preview({
        tokenId: id,
        expectedLocation: { setId: 'tokens', path: 'spacing' },
        changes: { value: numberValue(String(width)) },
      });
      const gesture =
        getWorkspaceCollaboration(doc).getLocalState().views[0]?.gesture;
      const body = gesture?.pageScenes?.find(
        ({ pageId }) => pageId === page.id,
      )?.scene;
      expect(body?.overrides?.first).toEqual({ transform: { width } });
      expect(body?.overrides?.second).toMatchObject({
        transform: { x: width + 4 },
      });
      expect(body?.overrides?.frame).toMatchObject({
        transform: { width: width + 14 },
      });
      expect(body?.overrides?.first?.transform).not.toHaveProperty('height');
      expect(Y.encodeStateAsUpdate(doc.ydoc)).toEqual(before);
    }
    session.cancel();
    expect(
      getWorkspaceCollaboration(doc).getLocalState().views[0]?.gesture,
    ).toBeUndefined();
    expect(local.getEffectiveNode('first')?.components.transform.height).toBe(
      900,
    );
    expect(local.getEffectiveNode('first')?.components.transform.width).toBe(
      10,
    );
    expect(Y.encodeStateAsUpdate(doc.ydoc)).toEqual(before);
    privateOverlay.clear();
    await doc.destroy();
  });

  it.each(['page', 'disconnect', 'dispose', 'authority'] as const)(
    'cancels token document drafts on view %s invalidation',
    async (reason) => {
      const { doc, id } = await setup();
      doc.tokenStore.setTokenSetStatus('tokens', 'enabled');
      const page = doc.getPages()[0]!;
      const secondId = doc.addPage('Second');
      const node = createNode('rect', {
        valueSources: {
          sources: { 'transform:width': { source: '{spacing}' } },
        },
      });
      page.sceneGraph.addNode(node);
      const local = new LocalScene(page.sceneGraph);
      const privateOwner = doc.tokenStore
        .getPreviewStore()
        .forOwner(Symbol('private'));
      privateOwner.set({
        ...doc.tokenStore.getToken(id)!,
        value: numberValue('99'),
      });
      const presence = getDocumentPresence(doc, `invalidate-${reason}`);
      presence.publishLocalViewState({
        pageId: page.id,
        cursor: null,
        selectedNodeIds: [],
      });
      const session = new TokenLiveEditSession({
        doc,
        presence,
        localScene: local,
        pageId: page.id,
      });
      const authority = createWorkspaceEditAuthority({
        capabilities: { canView: true, canEdit: true },
        authorizationVersion: 'before',
      });
      if (reason === 'authority') bindWorkspaceEditAuthority(doc, authority);
      const before = Y.encodeStateAsUpdate(doc.ydoc);
      session.begin();
      session.preview({
        tokenId: id,
        expectedLocation: { setId: 'tokens', path: 'spacing' },
        changes: { value: numberValue('8') },
      });
      expect(local.isEmpty()).toBe(false);
      if (reason === 'page')
        presence.publishLocalViewState({
          pageId: secondId,
          cursor: null,
          selectedNodeIds: [],
        });
      else if (reason === 'disconnect')
        getWorkspaceCollaboration(doc).connectionLost();
      else if (reason === 'authority')
        authority.update({
          capabilities: { canView: true, canEdit: false },
          authorizationVersion: 'after',
        });
      else presence.dispose();
      expect(local.isEmpty()).toBe(true);
      expect(
        getWorkspaceCollaboration(doc).getLocalState().views[0]?.gesture,
      ).toBeUndefined();
      expect(doc.tokenStore.resolve('spacing')).toMatchObject({
        kind: 'Resolved',
        value: 99,
      });
      await session.commit('Canceled edit');
      expect(Y.encodeStateAsUpdate(doc.ydoc)).toEqual(before);
      privateOwner.clear();
      await doc.destroy();
    },
  );

  it('publishes owned dependent-node previews and associates the same ID with the durable token commit', async () => {
    const { doc, id } = await setup();
    const page = doc.getPages()[0]!;
    const node = createNode('rect', {
      valueSources: { sources: { 'transform:width': { source: '{spacing}' } } },
    });
    node.id = 'dependent';
    page.sceneGraph.addNode(node);
    const localScene = new LocalScene(page.sceneGraph);
    const privateOwner = localScene.forOwner(Symbol('private'));
    privateOwner.overrideNode(node.id, { appearance: { opacity: 0.2 } });
    const presence = getDocumentPresence(doc, 'tokens');
    presence.publishLocalViewState({
      pageId: page.id,
      cursor: null,
      selectedNodeIds: [],
    });
    const begin = vi.spyOn(presence, 'beginAuthoredCommit');
    const session = new TokenLiveEditSession({
      doc,
      localScene,
      pageId: page.id,
      presence,
      gestureId: 'token-preview',
    });
    const before = Y.encodeStateVector(doc.ydoc);
    session.begin();
    session.preview({
      tokenId: id,
      expectedLocation: { setId: 'tokens', path: 'spacing' },
      changes: { value: numberValue('8') },
    });
    const gesture =
      getWorkspaceCollaboration(doc).getLocalState().views[0]?.gesture;
    expect(gesture?.id).toBe('token-preview');
    expect(
      gesture?.pageScenes?.find(({ pageId }) => pageId === page.id)?.scene
        .overrides?.['dependent'],
    ).toMatchObject({
      transform: { width: 8 },
    });
    expect(
      gesture?.pageScenes?.find(({ pageId }) => pageId === page.id)?.scene
        .overrides?.['dependent'],
    ).not.toHaveProperty('appearance');
    expect(Y.encodeStateVector(doc.ydoc)).toEqual(before);
    await session.commit('Edit token');
    expect(begin).toHaveBeenCalledExactlyOnceWith('token-preview');
    expect(
      getWorkspaceCollaboration(doc).getLocalState().views[0]?.gesture,
    ).toBeUndefined();
    expect(page.sceneGraph.getNode(node.id)?.components.transform.width).toBe(
      8,
    );
    expect(localScene.isOverridden(node.id)).toBe(true);
    privateOwner.clear();
    await doc.destroy();
  });

  it('previews by stable ID without Yjs writes and projects the reverse dependency closure', async () => {
    const { doc, id, dependents, session } = await setup();
    const before = Y.encodeStateVector(doc.ydoc);
    session.begin();
    session.preview({
      tokenId: id,
      expectedLocation: { setId: 'tokens', path: 'spacing' },
      changes: { value: numberValue('8') },
    });

    expect(doc.tokenStore.resolve('spacing')).toMatchObject({
      kind: 'Resolved',
      value: 8,
    });
    expect(doc.tokenStore.getToken(id)?.value).toEqual(numberValue('4'));
    expect(Y.encodeStateVector(doc.ydoc)).toEqual(before);
    expect(dependents.preview).toHaveBeenCalledWith({
      affectedPaths: ['spacing'],
    });
    session.cancel();
    expect(doc.tokenStore.resolve('spacing')).toMatchObject({
      kind: 'Resolved',
      value: 4,
    });
    expect(dependents.release).toHaveBeenCalledTimes(1);
    await doc.destroy();
  });

  it('commits the latest intent once while preserving a canonical remote metadata update', async () => {
    const { doc, id, dependents, session } = await setup();
    const beforeUndo = doc.undo.undoStackLength;
    session.begin();
    for (const source of ['6', '8', '12']) {
      session.preview({
        tokenId: id,
        expectedLocation: { setId: 'tokens', path: 'spacing' },
        changes: { value: numberValue(source) },
      });
    }
    doc.tokenStore.setToken('tokens', id, {
      ...doc.tokenStore.getToken(id)!,
      description: 'remote metadata',
    });
    doc.undo.stopCapturing();

    await session.commit('Edit token');

    expect(doc.tokenStore.getToken(id)).toMatchObject({
      description: 'remote metadata',
      value: numberValue('12'),
    });
    expect(doc.undo.undoStackLength).toBe(beforeUndo + 2); // remote update + one local edit
    expect(dependents.commit).toHaveBeenCalledTimes(1);
    expect(dependents.release).toHaveBeenCalledTimes(1);
    await doc.destroy();
  });

  it('fails closed and releases previews when the stable-ID target is deleted before commit', async () => {
    const { doc, id, dependents, session } = await setup();
    session.begin();
    session.preview({
      tokenId: id,
      expectedLocation: { setId: 'tokens', path: 'spacing' },
      changes: { value: numberValue('8') },
    });
    doc.tokenStore.removeToken(id);

    expect(() => session.commit('Edit token')).toThrow(/target.*changed/i);
    expect(dependents.commit).not.toHaveBeenCalled();
    expect(dependents.release).toHaveBeenCalledTimes(1);
    await doc.destroy();
  });

  it('projects reverse-dependent node values through the owner-scoped local scene and commits once', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `token-node-preview-${crypto.randomUUID()}`,
    });
    const id = parseTokenId('var-spacing');
    doc.tokenStore.addSet({ id: 'tokens', name: 'Tokens', tokens: {} });
    doc.tokenStore.setTokenSetStatus('tokens', 'enabled');
    doc.tokenStore.setToken('tokens', id, {
      id,
      setId: 'tokens',
      path: 'spacing',
      name: 'spacing',
      type: 'number',
      value: numberValue('4'),
    });
    const page = doc.getPages()[0]!;
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    });
    node.id = 'rect';
    node.components.valueSources = {
      sources: { 'transform:width': { source: '{spacing}' } },
    };
    page.sceneGraph.addNode(node);
    const localScene = new LocalScene(page.sceneGraph);
    const session = new TokenLiveEditSession({
      doc,
      localScene,
      pageId: page.id,
    });
    const before = Y.encodeStateVector(doc.ydoc);

    session.begin();
    session.preview({
      tokenId: id,
      expectedLocation: { setId: 'tokens', path: 'spacing' },
      changes: { value: numberValue('8') },
    });

    expect(
      localScene.getEffectiveNode('rect')?.components.transform.width,
    ).toBe(8);
    expect(page.sceneGraph.getNode('rect')?.components.transform.width).toBe(
      10,
    );
    expect(Y.encodeStateVector(doc.ydoc)).toEqual(before);

    await session.commit('Edit token');
    expect(doc.tokenStore.getToken(id)?.value).toEqual(numberValue('8'));
    expect(page.sceneGraph.getNode('rect')?.components.transform.width).toBe(8);
    expect(localScene.isEmpty()).toBe(true);
    await doc.destroy();
  });

  it('propagates the rebased canonical value instead of the session preview during commit', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `token-rebased-propagation-${crypto.randomUUID()}`,
    });
    const id = parseTokenId('var-spacing');
    doc.tokenStore.addSet({ id: 'tokens', name: 'Tokens', tokens: {} });
    doc.tokenStore.setTokenSetStatus('tokens', 'enabled');
    doc.tokenStore.setToken('tokens', id, {
      id,
      setId: 'tokens',
      path: 'spacing',
      name: 'spacing',
      type: 'number',
      value: numberValue('4'),
    });
    const page = doc.getPages()[0]!;
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    });
    node.id = 'rect';
    node.components.valueSources = {
      sources: { 'transform:width': { source: '{spacing}' } },
    };
    page.sceneGraph.addNode(node);
    const session = new TokenLiveEditSession({ doc });

    session.begin();
    session.preview({
      tokenId: id,
      expectedLocation: { setId: 'tokens', path: 'spacing' },
      changes: { path: 'gap', name: 'gap' },
    });
    doc.tokenStore.setToken('tokens', id, {
      ...doc.tokenStore.getToken(id)!,
      value: numberValue('20'),
    });
    doc.undo.stopCapturing();

    await session.commit('Rename token');

    expect(doc.tokenStore.getToken(id)).toMatchObject({
      path: 'gap',
      value: numberValue('20'),
    });
    expect(page.sceneGraph.getNode('rect')).toMatchObject({
      components: {
        transform: { width: 20 },
        valueSources: {
          sources: { 'transform:width': { source: '{gap}' } },
        },
      },
    });
    await doc.destroy();
  });

  it('replaces the complete owned node projection on every preview tick', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `token-replace-projection-${crypto.randomUUID()}`,
    });
    const id = parseTokenId('var-size');
    doc.tokenStore.addSet({ id: 'tokens', name: 'Tokens', tokens: {} });
    doc.tokenStore.setTokenSetStatus('tokens', 'enabled');
    doc.tokenStore.setToken('tokens', id, {
      id,
      setId: 'tokens',
      path: 'size',
      name: 'size',
      type: 'number',
      value: numberValue('4'),
    });
    const page = doc.getPages()[0]!;
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 4, height: 10, rotation: 0 },
      cornerRadius: { cornerRadius: uniformValue(0) },
    });
    node.id = 'rect';
    node.components.valueSources = {
      sources: {
        'transform:width': { source: '{size}' },
        'cornerRadius:all': { source: '{size}' },
      },
    };
    page.sceneGraph.addNode(node);
    const localScene = new LocalScene(page.sceneGraph);
    const session = new TokenLiveEditSession({
      doc,
      localScene,
      pageId: page.id,
    });

    session.begin();
    session.preview({
      tokenId: id,
      expectedLocation: { setId: 'tokens', path: 'size' },
      changes: { value: numberValue('6') },
    });
    expect(localScene.getEffectiveNode('rect')).toMatchObject({
      components: {
        transform: { width: 6 },
        cornerRadius: { cornerRadius: uniformValue(6) },
      },
    });

    // A step names what it changed, so the canvas redraws no more than that.
    const steps: LocalSceneChange[] = [];
    const stop = localScene.subscribe((change) => steps.push(change));
    for (const source of ['7', '7'])
      session.preview({
        tokenId: id,
        expectedLocation: { setId: 'tokens', path: 'size' },
        changes: { value: numberValue(source) },
      });
    stop();
    expect(steps.map(({ touched }) => touched)).toEqual([
      new Map([['rect', new Set(['transform', 'cornerRadius'])]]),
    ]);

    session.preview({
      tokenId: id,
      expectedLocation: { setId: 'tokens', path: 'size' },
      changes: { value: numberValue('4') },
    });

    expect(localScene.getEffectiveNode('rect')).toMatchObject({
      components: {
        transform: { width: 4 },
        cornerRadius: { cornerRadius: uniformValue(4) },
      },
    });
    session.cancel();
    await doc.destroy();
  });

  it('previews rename consumer remapping without changing canonical tokens or node sources', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `token-rename-preview-${crypto.randomUUID()}`,
    });
    const spacingId = parseTokenId('var-spacing');
    const semanticId = parseTokenId('var-semantic');
    doc.tokenStore.addSet({ id: 'tokens', name: 'Tokens', tokens: {} });
    doc.tokenStore.setTokenSetStatus('tokens', 'enabled');
    doc.tokenStore.setToken('tokens', spacingId, {
      id: spacingId,
      setId: 'tokens',
      path: 'spacing',
      name: 'spacing',
      type: 'number',
      value: numberValue('4'),
    });
    doc.tokenStore.setToken('tokens', semanticId, {
      id: semanticId,
      setId: 'tokens',
      path: 'semantic',
      name: 'semantic',
      type: 'number',
      value: numberValue('{spacing} * 2'),
    });
    const page = doc.getPages()[0]!;
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
    });
    node.id = 'rect';
    node.components.valueSources = {
      sources: {
        'transform:width': { source: '{spacing}' },
        'transform:height': { source: '{semantic}' },
      },
    };
    page.sceneGraph.addNode(node);
    const localScene = new LocalScene(page.sceneGraph);
    const session = new TokenLiveEditSession({
      doc,
      localScene,
      pageId: page.id,
    });
    const before = Y.encodeStateVector(doc.ydoc);

    session.begin();
    session.preview({
      tokenId: spacingId,
      expectedLocation: { setId: 'tokens', path: 'spacing' },
      changes: { path: 'gap', name: 'gap' },
      updateConsumers: true,
    });

    expect(doc.tokenStore.resolve('semantic')).toMatchObject({
      kind: 'Resolved',
      value: 8,
    });
    expect(localScene.getEffectiveNode('rect')).toMatchObject({
      components: {
        transform: { width: 4, height: 8 },
        valueSources: {
          sources: {
            'transform:width': { source: '{gap}' },
            'transform:height': { source: '{semantic}' },
          },
        },
      },
    });
    expect(doc.tokenStore.getToken(semanticId)?.value).toEqual(
      numberValue('{spacing} * 2'),
    );
    expect(
      page.sceneGraph.getNode('rect')?.components.valueSources?.sources[
        'transform:width'
      ]?.source,
    ).toBe('{spacing}');
    expect(Y.encodeStateVector(doc.ydoc)).toEqual(before);

    session.cancel();
    await doc.destroy();
  });

  it('releases token and node previews immediately when the canonical target disappears', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `token-target-invalidation-${crypto.randomUUID()}`,
    });
    const id = parseTokenId('var-spacing');
    doc.tokenStore.addSet({ id: 'tokens', name: 'Tokens', tokens: {} });
    doc.tokenStore.setTokenSetStatus('tokens', 'enabled');
    doc.tokenStore.setToken('tokens', id, {
      id,
      setId: 'tokens',
      path: 'spacing',
      name: 'spacing',
      type: 'number',
      value: numberValue('4'),
    });
    const page = doc.getPages()[0]!;
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    });
    node.id = 'rect';
    node.components.valueSources = {
      sources: { 'transform:width': { source: '{spacing}' } },
    };
    page.sceneGraph.addNode(node);
    const localScene = new LocalScene(page.sceneGraph);
    const session = new TokenLiveEditSession({
      doc,
      localScene,
      pageId: page.id,
    });

    session.begin();
    session.preview({
      tokenId: id,
      expectedLocation: { setId: 'tokens', path: 'spacing' },
      changes: { value: numberValue('8') },
    });
    expect(
      localScene.getEffectiveNode('rect')?.components.transform.width,
    ).toBe(8);

    doc.tokenStore.removeToken(id);

    expect(localScene.isEmpty()).toBe(true);
    expect(doc.tokenStore.getPreviewStore().hasPreviews()).toBe(false);
    expect(() =>
      session.preview({
        tokenId: id,
        expectedLocation: { setId: 'tokens', path: 'spacing' },
        changes: { value: numberValue('12') },
      }),
    ).toThrow(/target.*changed/i);
    await doc.destroy();
  });

  it('does not invalidate itself while committing a rename with token consumers', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `token-own-rename-${crypto.randomUUID()}`,
    });
    const spacingId = parseTokenId('var-spacing');
    const semanticId = parseTokenId('var-semantic');
    doc.tokenStore.addSet({ id: 'tokens', name: 'Tokens', tokens: {} });
    doc.tokenStore.setTokenSetStatus('tokens', 'enabled');
    doc.tokenStore.setToken('tokens', spacingId, {
      id: spacingId,
      setId: 'tokens',
      path: 'spacing',
      name: 'spacing',
      type: 'number',
      value: numberValue('4'),
    });
    doc.tokenStore.setToken('tokens', semanticId, {
      id: semanticId,
      setId: 'tokens',
      path: 'semantic',
      name: 'semantic',
      type: 'number',
      value: numberValue('{spacing} * 2'),
    });
    const lifecycle: string[] = [];
    const dependents: TokenDependentProjection = {
      preview: () => lifecycle.push('preview'),
      commit: () => lifecycle.push('commit'),
      release: () => lifecycle.push('release'),
    };
    const session = new TokenLiveEditSession({ doc, dependents });

    session.begin();
    session.preview({
      tokenId: spacingId,
      expectedLocation: { setId: 'tokens', path: 'spacing' },
      changes: { path: 'gap', name: 'gap' },
      updateConsumers: true,
    });
    await session.commit('Rename token');

    expect(lifecycle).toEqual(['preview', 'commit', 'release']);
    expect(doc.tokenStore.getToken(semanticId)?.value).toEqual(
      numberValue('{gap} * 2'),
    );
    await doc.destroy();
  });
});
