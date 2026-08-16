import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { parseVariableId, type AnyVariableValue } from '@repo/engine/variables';
import { createNode } from '@repo/engine/nodes';
import { LocalScene } from '@repo/engine/scene';
import { uniformValue } from '@repo/shared';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  VariableLiveEditSession,
  type VariableDependentProjection,
} from '@/features/editor/core/workspace/projections/VariableLiveEditProjection';

async function setup() {
  const doc = await WorkspaceTesting.open({
    workspaceId: `variable-preview-${crypto.randomUUID()}`,
  });
  const id = parseVariableId('var-spacing');
  doc.variableStore.addSet({ id: 'tokens', name: 'Tokens', variables: {} });
  doc.variableStore.setVariable('tokens', id, {
    id,
    setId: 'tokens',
    path: 'spacing',
    name: 'spacing',
    type: 'number',
    value: { type: 'number', source: '4' },
    description: 'canonical',
  });
  doc.undo.stopCapturing();
  const dependents: VariableDependentProjection = {
    preview: vi.fn(),
    commit: vi.fn(),
    release: vi.fn(),
  };
  const session = new VariableLiveEditSession({ doc, dependents });
  return { doc, id, dependents, session };
}

const numberValue = (source: string): AnyVariableValue => ({
  type: 'number',
  source,
});

describe('VariableLiveEditSession', () => {
  it('previews by stable ID without Yjs writes and projects the reverse dependency closure', async () => {
    const { doc, id, dependents, session } = await setup();
    const before = Y.encodeStateVector(doc.ydoc);
    session.begin();
    session.preview({
      variableId: id,
      expectedLocation: { setId: 'tokens', path: 'spacing' },
      changes: { value: numberValue('8') },
    });

    expect(doc.variableStore.resolve('spacing')).toMatchObject({
      kind: 'Resolved',
      value: 8,
    });
    expect(doc.variableStore.getVariable(id)?.value).toEqual(numberValue('4'));
    expect(Y.encodeStateVector(doc.ydoc)).toEqual(before);
    expect(dependents.preview).toHaveBeenCalledWith({
      affectedPaths: ['spacing'],
    });
    session.cancel();
    expect(doc.variableStore.resolve('spacing')).toMatchObject({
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
        variableId: id,
        expectedLocation: { setId: 'tokens', path: 'spacing' },
        changes: { value: numberValue(source) },
      });
    }
    doc.variableStore.setVariable('tokens', id, {
      ...doc.variableStore.getVariable(id)!,
      description: 'remote metadata',
    });
    doc.undo.stopCapturing();

    await session.commit('Edit variable');

    expect(doc.variableStore.getVariable(id)).toMatchObject({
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
      variableId: id,
      expectedLocation: { setId: 'tokens', path: 'spacing' },
      changes: { value: numberValue('8') },
    });
    doc.variableStore.removeVariable(id);

    expect(() => session.commit('Edit variable')).toThrow(/target.*changed/i);
    expect(dependents.commit).not.toHaveBeenCalled();
    expect(dependents.release).toHaveBeenCalledTimes(1);
    await doc.destroy();
  });

  it('projects reverse-dependent node values through the owner-scoped local scene and commits once', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `variable-node-preview-${crypto.randomUUID()}`,
    });
    const id = parseVariableId('var-spacing');
    doc.variableStore.addSet({ id: 'tokens', name: 'Tokens', variables: {} });
    doc.variableStore.setTokenSetStatus('tokens', 'enabled');
    doc.variableStore.setVariable('tokens', id, {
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
    const session = new VariableLiveEditSession({
      doc,
      localScene,
      pageId: page.id,
    });
    const before = Y.encodeStateVector(doc.ydoc);

    session.begin();
    session.preview({
      variableId: id,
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

    await session.commit('Edit variable');
    expect(doc.variableStore.getVariable(id)?.value).toEqual(numberValue('8'));
    expect(page.sceneGraph.getNode('rect')?.components.transform.width).toBe(8);
    expect(localScene.isEmpty()).toBe(true);
    await doc.destroy();
  });

  it('propagates the rebased canonical value instead of the session preview during commit', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `variable-rebased-propagation-${crypto.randomUUID()}`,
    });
    const id = parseVariableId('var-spacing');
    doc.variableStore.addSet({ id: 'tokens', name: 'Tokens', variables: {} });
    doc.variableStore.setTokenSetStatus('tokens', 'enabled');
    doc.variableStore.setVariable('tokens', id, {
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
    const session = new VariableLiveEditSession({ doc });

    session.begin();
    session.preview({
      variableId: id,
      expectedLocation: { setId: 'tokens', path: 'spacing' },
      changes: { path: 'gap', name: 'gap' },
    });
    doc.variableStore.setVariable('tokens', id, {
      ...doc.variableStore.getVariable(id)!,
      value: numberValue('20'),
    });
    doc.undo.stopCapturing();

    await session.commit('Rename variable');

    expect(doc.variableStore.getVariable(id)).toMatchObject({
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
      workspaceId: `variable-replace-projection-${crypto.randomUUID()}`,
    });
    const id = parseVariableId('var-size');
    doc.variableStore.addSet({ id: 'tokens', name: 'Tokens', variables: {} });
    doc.variableStore.setTokenSetStatus('tokens', 'enabled');
    doc.variableStore.setVariable('tokens', id, {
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
    const session = new VariableLiveEditSession({
      doc,
      localScene,
      pageId: page.id,
    });

    session.begin();
    session.preview({
      variableId: id,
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
      variableId: id,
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

  it('previews rename consumer remapping without changing canonical variables or node sources', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `variable-rename-preview-${crypto.randomUUID()}`,
    });
    const spacingId = parseVariableId('var-spacing');
    const semanticId = parseVariableId('var-semantic');
    doc.variableStore.addSet({ id: 'tokens', name: 'Tokens', variables: {} });
    doc.variableStore.setTokenSetStatus('tokens', 'enabled');
    doc.variableStore.setVariable('tokens', spacingId, {
      id: spacingId,
      setId: 'tokens',
      path: 'spacing',
      name: 'spacing',
      type: 'number',
      value: numberValue('4'),
    });
    doc.variableStore.setVariable('tokens', semanticId, {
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
    const session = new VariableLiveEditSession({
      doc,
      localScene,
      pageId: page.id,
    });
    const before = Y.encodeStateVector(doc.ydoc);

    session.begin();
    session.preview({
      variableId: spacingId,
      expectedLocation: { setId: 'tokens', path: 'spacing' },
      changes: { path: 'gap', name: 'gap' },
      updateConsumers: true,
    });

    expect(doc.variableStore.resolve('semantic')).toMatchObject({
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
    expect(doc.variableStore.getVariable(semanticId)?.value).toEqual(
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

  it('releases variable and node previews immediately when the canonical target disappears', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `variable-target-invalidation-${crypto.randomUUID()}`,
    });
    const id = parseVariableId('var-spacing');
    doc.variableStore.addSet({ id: 'tokens', name: 'Tokens', variables: {} });
    doc.variableStore.setTokenSetStatus('tokens', 'enabled');
    doc.variableStore.setVariable('tokens', id, {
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
    const session = new VariableLiveEditSession({
      doc,
      localScene,
      pageId: page.id,
    });

    session.begin();
    session.preview({
      variableId: id,
      expectedLocation: { setId: 'tokens', path: 'spacing' },
      changes: { value: numberValue('8') },
    });
    expect(localScene.getEffectiveNode('rect')?.components.transform.width).toBe(
      8,
    );

    doc.variableStore.removeVariable(id);

    expect(localScene.isEmpty()).toBe(true);
    expect(doc.variableStore.getPreviewStore().hasPreviews()).toBe(false);
    expect(() =>
      session.preview({
        variableId: id,
        expectedLocation: { setId: 'tokens', path: 'spacing' },
        changes: { value: numberValue('12') },
      }),
    ).toThrow(/target.*changed/i);
    await doc.destroy();
  });

  it('does not invalidate itself while committing a rename with variable consumers', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `variable-own-rename-${crypto.randomUUID()}`,
    });
    const spacingId = parseVariableId('var-spacing');
    const semanticId = parseVariableId('var-semantic');
    doc.variableStore.addSet({ id: 'tokens', name: 'Tokens', variables: {} });
    doc.variableStore.setTokenSetStatus('tokens', 'enabled');
    doc.variableStore.setVariable('tokens', spacingId, {
      id: spacingId,
      setId: 'tokens',
      path: 'spacing',
      name: 'spacing',
      type: 'number',
      value: numberValue('4'),
    });
    doc.variableStore.setVariable('tokens', semanticId, {
      id: semanticId,
      setId: 'tokens',
      path: 'semantic',
      name: 'semantic',
      type: 'number',
      value: numberValue('{spacing} * 2'),
    });
    const lifecycle: string[] = [];
    const dependents: VariableDependentProjection = {
      preview: () => lifecycle.push('preview'),
      commit: () => lifecycle.push('commit'),
      release: () => lifecycle.push('release'),
    };
    const session = new VariableLiveEditSession({ doc, dependents });

    session.begin();
    session.preview({
      variableId: spacingId,
      expectedLocation: { setId: 'tokens', path: 'spacing' },
      changes: { path: 'gap', name: 'gap' },
      updateConsumers: true,
    });
    await session.commit('Rename variable');

    expect(lifecycle).toEqual(['preview', 'commit', 'release']);
    expect(doc.variableStore.getVariable(semanticId)?.value).toEqual(
      numberValue('{gap} * 2'),
    );
    await doc.destroy();
  });
});
