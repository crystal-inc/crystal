import { afterEach, describe, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import {
  canBindToken,
  compatibleTargetsForToken,
  type Token,
  type TokenType,
} from '@repo/engine/variables';
import { preparePropertySource, TOKEN_DOMAIN } from '@repo/engine/tokens';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { propagateValueSources, WorkspaceActionRunner } from '@repo/workspace';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import {
  setNumericPropertySource,
  setValueSource,
} from '@/features/editor/core/operations/values';
import {
  addTestSet,
  getTestToken,
  setTestToken,
} from '../../../_variableTestUtils';
import { compatibleTokenTypesForTarget } from '@/features/editor/core/values/autocomplete/filterTokens';

const cleanup: Array<() => void> = [];

afterEach(() => {
  for (const dispose of cleanup.splice(0)) dispose();
});

describe('Property-source adapters', () => {
  it('keeps autocomplete, picker, apply menu, and propagation on the Width catalog', () => {
    const width = { kind: 'transform', field: 'width' } as const;
    const card = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 80, rotation: 0 },
    });
    const autocomplete = compatibleTokenTypesForTarget(width);
    const advertised = TOKEN_DOMAIN.forProperty('geometry.width')?.types ?? [];
    expect(autocomplete).toEqual(advertised);

    for (const [type, source] of [
      ['number', '2rem'],
      ['dimension', '2rem'],
      ['sizing', '2rem'],
      ['spacing', '2rem'],
      ['opacity', '40%'],
      ['borderRadius', '2rem'],
    ] as const satisfies readonly (readonly [TokenType, string])[]) {
      const token = {
        name: `card.${type}`,
        type,
        value: { type, source },
      } as Token;
      const picker = canBindToken(token, width);
      const applyMenu = compatibleTargetsForToken(card, type).some(
        (target) => target.kind === 'transform' && target.field === 'width',
      );
      const propagation = preparePropertySource({
        sceneTarget: { kind: 'node', nodeId: card.id },
        bindingTarget: width,
        authoredSource: `{card.${type}}`,
        tokenSnapshot: {
          values: new Map([[`card.${type}`, { type, source }]]),
          enabledPaths: new Set([`card.${type}`]),
        },
        environment: { baseFontSize: 16 },
      }).ok;
      const expected = advertised.includes(type);

      expect({
        autocomplete: autocomplete.includes(type),
        picker,
        applyMenu,
        propagation,
      }).toEqual({
        autocomplete: expected,
        picker: expected,
        applyMenu: expected,
        propagation: expected,
      });
    }
  });

  it.each([
    [
      'number',
      'card.number',
      '2rem',
      '3rem',
      { kind: 'transform', field: 'width' },
    ],
    [
      'dimension',
      'card.dimension',
      '2em',
      '3em',
      { kind: 'transform', field: 'height' },
    ],
    [
      'spacing',
      'card.spacing',
      '12px',
      '13px',
      { kind: 'transform', field: 'x' },
    ],
    [
      'opacity',
      'card.opacity',
      '40%',
      '50%',
      { kind: 'appearance', field: 'opacity' },
    ],
    [
      'borderRadius',
      'card.radius',
      '6px',
      '7px',
      { kind: 'cornerRadius', field: 'all' },
    ],
  ] as const)(
    'picker, typed input, and propagation agree for %s',
    async (type, path, source, propagatedSource, target) => {
      const doc = await WorkspaceTesting.open({
        workspaceId: `property-source-adapters-${crypto.randomUUID()}`,
      });
      setCurrentDoc(doc);
      const page = doc.getPages()[0]!;
      const detachGraph = attachSceneGraph(page.sceneGraph);
      cleanup.push(() => {
        detachGraph();
        setCurrentDoc(null);
        void doc.destroy();
      });
      addTestSet(doc.tokenStore, {
        id: 'tokens',
        name: 'Tokens',
        tokens: {
          [path]: {
            name: path,
            type,
            value: { type, source },
          },
        },
      });
      const card = createNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 80, rotation: 0 },
      });
      const typedCard = createNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 80, rotation: 0 },
      });
      await doc.atomic('Add cards', () => {
        page.sceneGraph.addNode(card);
        page.sceneGraph.addNode(typedCard);
      });

      const picker = await setNumericPropertySource({
        doc,
        pageId: page.id,
        sceneTarget: { kind: 'node', nodeId: card.id },
        target,
        text: `{${path}}`,
      });
      const typedInput = await setValueSource({
        nodeId: typedCard.id,
        target,
        text: `{${path}}`,
      });
      const token = getTestToken(doc.tokenStore, 'tokens', path)!;
      setTestToken(doc.tokenStore, 'tokens', path, {
        ...token,
        value: { type, source: propagatedSource },
      });
      const propagation = await new WorkspaceActionRunner(doc).run(
        'Propagate card size',
        (mutation) => propagateValueSources(doc, mutation, new Set([path])),
      );

      expect(picker.ok).toBe(true);
      expect(typedInput.ok).toBe(true);
      expect(propagation.ok).toBe(true);
      const pickerData = picker.data;
      const typedInputData = typedInput.data;
      expect(pickerData).toBeDefined();
      expect(typedInputData).toBeDefined();
      if (
        !picker.ok ||
        !typedInput.ok ||
        !propagation.ok ||
        !pickerData ||
        !typedInputData
      )
        return;
      expect(typedInputData).toMatchObject({
        propertyTarget: pickerData.propertyTarget,
        authoredSource: pickerData.authoredSource,
        resolvedValue: pickerData.resolvedValue,
        source: pickerData.source,
      });
      expect(propagation.value).toHaveLength(2);
      expect(propagation.value.every((entry) => entry.ok)).toBe(true);
    },
  );

  it.each([
    [
      'boolean',
      'atomic.visible',
      'false',
      'rect',
      { kind: 'appearance-visibility' },
      false,
    ],
    [
      'string',
      'atomic.content',
      'Hello',
      'text',
      { kind: 'text', field: 'content' },
      'Hello',
    ],
    [
      'fontFamily',
      'atomic.family',
      'Inter',
      'text',
      { kind: 'text', field: 'fontFamily' },
      'Inter',
    ],
    [
      'fontWeight',
      'atomic.weight',
      '700',
      'text',
      { kind: 'text', field: 'fontWeight' },
      700,
    ],
    [
      'textCase',
      'atomic.case',
      'upper',
      'text',
      { kind: 'text', field: 'textCase' },
      'upper',
    ],
    [
      'textDecoration',
      'atomic.decoration',
      'underline',
      'text',
      { kind: 'text', field: 'textDecoration' },
      'underline',
    ],
  ] as const)(
    'picker and typed source share the canonical %s Property adapter',
    async (type, path, source, nodeType, target, expectedValue) => {
      const doc = await WorkspaceTesting.open({
        workspaceId: `atomic-property-source-adapters-${crypto.randomUUID()}`,
      });
      setCurrentDoc(doc);
      const page = doc.getPages()[0]!;
      const detachGraph = attachSceneGraph(page.sceneGraph);
      cleanup.push(() => {
        detachGraph();
        setCurrentDoc(null);
        void doc.destroy();
      });
      let token: Token;
      switch (type) {
        case 'boolean':
          token = { name: path, type, value: { type, source } };
          break;
        case 'string':
          token = { name: path, type, value: { type, source } };
          break;
        case 'fontFamily':
          token = { name: path, type, value: { type, source } };
          break;
        case 'fontWeight':
          token = { name: path, type, value: { type, source } };
          break;
        case 'textCase':
          token = { name: path, type, value: { type, source } };
          break;
        case 'textDecoration':
          token = { name: path, type, value: { type, source } };
          break;
      }
      addTestSet(doc.tokenStore, {
        id: 'atomic',
        name: 'Atomic',
        tokens: { [path]: token },
      });
      const pickerNode = createNode(nodeType);
      const typedNode = createNode(nodeType);
      await doc.atomic('Add atomic targets', () => {
        page.sceneGraph.addNode(pickerNode);
        page.sceneGraph.addNode(typedNode);
      });

      const picker = await setNumericPropertySource({
        doc,
        pageId: page.id,
        sceneTarget: { kind: 'node', nodeId: pickerNode.id },
        target,
        text: `{${path}}`,
      });
      const typed = await setValueSource({
        nodeId: typedNode.id,
        target,
        text: `{${path}}`,
      });

      expect(picker).toMatchObject({
        ok: true,
        data: { resolvedValue: expectedValue },
      });
      expect(typed).toMatchObject({
        ok: true,
        data: { resolvedValue: expectedValue },
      });
    },
  );
});
