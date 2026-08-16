import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { parseTokenId, type TokenValue } from '@repo/engine/variables';
import { createNode } from '@repo/engine/nodes';
import { LocalScene } from '@repo/engine/scene';
import { uniformValue } from '@repo/shared';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  TokenLiveEditSession,
  type TokenDependentProjection,
} from '@/features/editor/core/workspace/projections/VariableLiveEditProjection';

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
      transform: { x: 0, y: 0, width: 10, height: 10 , rotation: 0 },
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
      transform: { x: 0, y: 0, width: 10, height: 10 , rotation: 0 },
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
      transform: { x: 0, y: 0, width: 4, height: 10 , rotation: 0 },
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
      transform: { x: 0, y: 0, width: 1, height: 1 , rotation: 0 },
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
      transform: { x: 0, y: 0, width: 10, height: 10 , rotation: 0 },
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
    expect(localScene.getEffectiveNode('rect')?.components.transform.width).toBe(
      8,
    );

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
