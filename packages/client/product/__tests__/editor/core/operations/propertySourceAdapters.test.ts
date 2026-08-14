import { afterEach, describe, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import {
  canBindVariable,
  compatibleTargetsForVariable,
  type Variable,
  type VariableType,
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
import { addTestSet } from '../../../_variableTestUtils';
import { compatibleTokenTypesForTarget } from '@/features/editor/core/values/autocomplete/filterTokens';

const cleanup: Array<() => void> = [];

afterEach(() => {
  for (const dispose of cleanup.splice(0)) dispose();
});

describe('numeric Property-source adapters', () => {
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
    ] as const satisfies readonly (readonly [VariableType, string])[]) {
      const variable = {
        name: `card.${type}`,
        type,
        value: { type, source },
      } as Variable;
      const picker = canBindVariable(variable, width);
      const applyMenu = compatibleTargetsForVariable(card, type).some(
        (target) => target.kind === 'transform' && target.field === 'width',
      );
      const propagation = preparePropertySource({
        sceneTarget: { kind: 'node', nodeId: card.id },
        bindingTarget: width,
        authoredSource: `{card.${type}}`,
        tokenSnapshot: {
          values: new Map([[`card.${type}`, { type, source }]]),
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
    ['number', 'card.number', '2rem', { kind: 'transform', field: 'width' }],
    [
      'dimension',
      'card.dimension',
      '2em',
      { kind: 'transform', field: 'height' },
    ],
    ['spacing', 'card.spacing', '12px', { kind: 'transform', field: 'x' }],
    [
      'opacity',
      'card.opacity',
      '40%',
      { kind: 'appearance', field: 'opacity' },
    ],
    [
      'borderRadius',
      'card.radius',
      '6px',
      { kind: 'cornerRadius', field: 'all' },
    ],
  ] as const)(
    'picker, typed input, and propagation agree for %s',
    async (type, path, source, target) => {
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
      addTestSet(doc.variableStore, {
        id: 'tokens',
        name: 'Tokens',
        variables: {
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
      await doc.atomic('Add card', () => page.sceneGraph.addNode(card));

      const picker = await setNumericPropertySource({
        doc,
        pageId: page.id,
        sceneTarget: { kind: 'node', nodeId: card.id },
        target,
        text: `{${path}}`,
      });
      const typedInput = await setValueSource({
        nodeId: card.id,
        target,
        text: `{${path}}`,
      });
      const propagation = await new WorkspaceActionRunner(doc).run(
        'Propagate card size',
        (mutation) => propagateValueSources(doc, mutation, new Set([path])),
      );

      expect(picker.ok).toBe(true);
      expect(typedInput.ok).toBe(true);
      expect(propagation.ok).toBe(true);
      if (!picker.ok || !typedInput.ok || !propagation.ok) return;
      expect(picker.data).toEqual(typedInput.data);
      expect(propagation.value).toEqual([{ ok: true, value: picker.data }]);
    },
  );
});
