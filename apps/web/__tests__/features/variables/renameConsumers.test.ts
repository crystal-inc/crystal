import { describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { Variable, VariableSet } from '@repo/engine/variables';
import { renameVariableWithConsumers } from '@/features/variables/shared/operations/renameConsumers';

function makeSet(id: string, variables: Record<string, Variable>): VariableSet {
  return { id, name: id, variables };
}

describe('renameVariableWithConsumers', () => {
  it('rewrites expression references in other variables and bindings on nodes', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'w1' });

    // A set with `colors.primary` (raw color) + `colors.background`
    // (expression that references `{colors.primary}`).
    const primary: Variable = {
      name: 'colors.primary',
      type: 'color',
      value: {
        kind: 'raw',
        value: { r: 1, g: 0, b: 0, a: 1 },
      } as Variable['value'],
    };
    const background: Variable = {
      name: 'colors.background',
      type: 'color',
      value: {
        kind: 'expression',
        expr: '{colors.primary}',
        expectedType: 'color',
      } as Variable['value'],
    };
    doc.labeledTransact('seed variables', () => {
      doc.variableStore.addSet(
        makeSet('colors', {
          'colors.primary': primary,
          'colors.background': background,
        }),
      );
    });

    // A node on the default page with a variableBinding to colors.primary.
    const page = doc.getPages()[0]!;
    doc.labeledTransact('seed node', () => {
      page.sceneGraph.addNode({
        id: 'rect1',
        type: 'rect',
        name: 'R',
        parentId: null,
        components: {
          transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
          appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
          variableBindings: {
            bindings: {
              'fills[0].color': {
                variablePath: 'colors.primary',
                expectedType: 'color',
              },
            },
          },
        },
      });
    });

    // Rename.
    doc.labeledTransact('rename', () => {
      renameVariableWithConsumers(doc, 'colors', 'colors.primary', 'colors.brand.primary', {
        updateConsumers: true,
      });
    });

    // Assert — background expression is rewritten.
    const bgAfter = doc.variableStore.getVariable('colors', 'colors.background');
    expect(bgAfter).toBeDefined();
    expect((bgAfter!.value as { expr: string }).expr).toBe('{colors.brand.primary}');

    // Primary moved to the new path.
    expect(doc.variableStore.getVariable('colors', 'colors.primary')).toBeUndefined();
    expect(doc.variableStore.getVariable('colors', 'colors.brand.primary')).toBeDefined();

    // Node binding is rewritten.
    const nodeAfter = page.sceneGraph.getNode('rect1');
    const bindingsAfter = nodeAfter?.components.variableBindings?.bindings;
    expect(bindingsAfter?.['fills[0].color']?.variablePath).toBe('colors.brand.primary');

    doc.destroy();
  });

  it('updateConsumers=false leaves references pointing at old path', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'w1' });
    const background: Variable = {
      name: 'colors.background',
      type: 'color',
      value: {
        kind: 'expression',
        expr: '{colors.primary}',
        expectedType: 'color',
      } as Variable['value'],
    };
    const primary: Variable = {
      name: 'colors.primary',
      type: 'color',
      value: { kind: 'raw', value: { r: 1, g: 0, b: 0, a: 1 } } as Variable['value'],
    };
    doc.labeledTransact('seed', () => {
      doc.variableStore.addSet(
        makeSet('s', {
          'colors.primary': primary,
          'colors.background': background,
        }),
      );
    });
    doc.labeledTransact('rename', () => {
      renameVariableWithConsumers(doc, 's', 'colors.primary', 'colors.brand', {
        updateConsumers: false,
      });
    });
    const bg = doc.variableStore.getVariable('s', 'colors.background');
    expect((bg!.value as { expr: string }).expr).toBe('{colors.primary}');
    doc.destroy();
  });

  it('returns conflict=true without mutating when newPath exists', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'w1' });
    const a: Variable = {
      name: 'a',
      type: 'number',
      value: { kind: 'raw', value: 1 } as Variable['value'],
    };
    const b: Variable = {
      name: 'b',
      type: 'number',
      value: { kind: 'raw', value: 2 } as Variable['value'],
    };
    doc.labeledTransact('seed', () => {
      doc.variableStore.addSet(makeSet('s', { a, b }));
    });
    const report = doc.labeledTransact('rename', () =>
      renameVariableWithConsumers(doc, 's', 'a', 'b', { updateConsumers: true }),
    );
    expect(report.conflict).toBe(true);
    // Both variables should still exist at their original paths.
    expect(doc.variableStore.getVariable('s', 'a')).toBeDefined();
    expect(doc.variableStore.getVariable('s', 'b')).toBeDefined();
    doc.destroy();
  });
});
