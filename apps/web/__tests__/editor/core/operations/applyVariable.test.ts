import { afterEach, describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import type { Variable, VariableSet } from '@repo/engine/variables';
import { createNode } from '@repo/engine/nodes';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import {
  applyVariable,
  removeVariable,
  isVariableApplied,
  canApplyVariable,
  clearBindingAt,
} from '@/features/editor/core/operations/variables';

/**
 * Integration tests for `applyVariable` and friends. Each test boots a
 * fresh in-memory `WorkspaceDoc` (no IDB), attaches the scene store shim,
 * adds nodes + variables, then asserts the actual binding entries written
 * AND the resolved values landing on the node properties.
 *
 * These are unit tests in the sense that they don't render React or hit
 * real persistence — but they do exercise the production wiring
 * (currentDoc + scene-store shim + engine writeResolvedValue) end-to-end
 * inside a single in-memory doc.
 */

let cleanups: Array<() => void> = [];

afterEach(() => {
  for (const fn of cleanups.splice(0)) fn();
});

async function setup() {
  const doc = await WorkspaceTesting.open({ workspaceId: `ws-${Math.random().toString(36).slice(2)}` });
  setCurrentDoc(doc);
  const page = doc.getPages()[0]!;
  const detachScene = attachSceneGraph(page.sceneGraph);
  cleanups.push(() => {
    detachScene();
    setCurrentDoc(null);
    void doc.destroy();
  });
  return { doc, graph: page.sceneGraph };
}

function makeSet(id: string, variables: Record<string, Variable>): VariableSet {
  return { id, name: id, variables };
}

function addVariable(doc: WorkspaceDoc, setId: string, variable: Variable) {
  doc.labeledTransact('seed variable', () => {
    if (!doc.variableStore.getSet(setId)) {
      doc.variableStore.addSet(makeSet(setId, {}));
    }
    doc.variableStore.setVariable(setId, variable.name, variable);
  });
}

describe('applyVariable — atomic color → fill paint', () => {
  it('binds the fill paint and writes the resolved RGBA', async () => {
    const { doc, graph } = await setup();
    const node = createNode('rect', undefined, {
      fills: {
        fills: [
          {
            referenceId: 'fill-A',
            paint: { type: 'solid', color: { r: 1, g: 1, b: 1, a: 1 } },
            opacity: 1,
            visible: true,
            blendMode: 'normal',
          },
        ],
      },
    });
    doc.labeledTransact('add node', () => graph.addNode(node));
    addVariable(doc, 'colors', {
      name: 'brand.primary',
      type: 'color',
      value: { kind: 'raw', value: { r: 0.2, g: 0.4, b: 0.8, a: 1 } } as Variable['value'],
    });

    doc.labeledTransact('apply', () =>
      expect(applyVariable(node.id, { name: 'brand.primary', type: 'color' })).toBe(true),
    );

    const updated = graph.getNode(node.id)!;
    // Binding entry written under the fill key.
    expect(updated.components.variableBindings?.bindings['fill:fill-A:paint']?.variablePath).toBe(
      'brand.primary',
    );
    // Resolved RGBA written to the fill's paint.
    const paint = updated.components.fills!.fills[0]!.paint;
    expect(paint).toEqual({ type: 'solid', color: { r: 0.2, g: 0.4, b: 0.8, a: 1 } });
  });

  it('isVariableApplied / canApplyVariable behave correctly across the apply → remove cycle', async () => {
    const { doc, graph } = await setup();
    const node = createNode('rect', undefined, {
      fills: {
        fills: [
          {
            referenceId: 'fill-A',
            paint: { type: 'solid', color: { r: 1, g: 1, b: 1, a: 1 } },
            opacity: 1,
            visible: true,
            blendMode: 'normal',
          },
        ],
      },
    });
    doc.labeledTransact('add node', () => graph.addNode(node));
    addVariable(doc, 'colors', {
      name: 'c.x',
      type: 'color',
      value: { kind: 'raw', value: { r: 0, g: 0, b: 0, a: 1 } } as Variable['value'],
    });
    const ref = { name: 'c.x', type: 'color' } as const;

    expect(canApplyVariable(node.id, ref)).toBe(true);
    expect(isVariableApplied(node.id, ref)).toBe(false);

    doc.labeledTransact('apply', () => applyVariable(node.id, ref));
    expect(isVariableApplied(node.id, ref)).toBe(true);

    doc.labeledTransact('remove', () => removeVariable(node.id, ref));
    expect(isVariableApplied(node.id, ref)).toBe(false);
    // Binding component is dropped entirely once the last entry goes.
    expect(graph.getNode(node.id)!.components.variableBindings).toBeUndefined();
  });
});

describe('applyVariable — gradient → fill paint (passes GradientPaint through)', () => {
  it('writes the resolved GradientPaint into the fill (not wrapped as solid)', async () => {
    const { doc, graph } = await setup();
    const node = createNode('rect', undefined, {
      fills: {
        fills: [
          {
            referenceId: 'fill-A',
            paint: { type: 'solid', color: { r: 1, g: 1, b: 1, a: 1 } },
            opacity: 1,
            visible: true,
            blendMode: 'normal',
          },
        ],
      },
    });
    doc.labeledTransact('add node', () => graph.addNode(node));
    addVariable(doc, 'gradients', {
      name: 'grad.sunset',
      type: 'gradient',
      value: {
        kind: 'raw',
        value: {
          type: 'linear',
          stops: [
            { color: { kind: 'raw', value: { r: 1, g: 0, b: 0, a: 1 } }, position: 0 },
            { color: { kind: 'raw', value: { r: 0, g: 0, b: 1, a: 1 } }, position: 1 },
          ],
          angle: 90,
        },
      } as Variable['value'],
    });

    doc.labeledTransact('apply', () =>
      applyVariable(node.id, { name: 'grad.sunset', type: 'gradient' }),
    );

    const paint = graph.getNode(node.id)!.components.fills!.fills[0]!.paint;
    expect(paint.type).toBe('linear-gradient');
  });
});

describe('applyVariable — typography (composite fanout)', () => {
  it('binds 8 text fields and writes the resolved sub-values to each', async () => {
    const { doc, graph } = await setup();
    const node = createNode('text');
    doc.labeledTransact('add node', () => graph.addNode(node));
    addVariable(doc, 'typo', {
      name: 'typo.heading',
      type: 'typography',
      value: {
        kind: 'raw',
        value: {
          fontFamily: { kind: 'raw', value: 'Inter' },
          fontSize: { kind: 'raw', value: 32 },
          fontWeight: { kind: 'raw', value: 700 },
          lineHeight: { kind: 'raw', value: 40 },
          letterSpacing: { kind: 'raw', value: 0.5 },
          paragraphSpacing: { kind: 'raw', value: 12 },
          textCase: { kind: 'raw', value: 'uppercase' },
          textDecoration: { kind: 'raw', value: 'none' },
        },
      } as Variable['value'],
    });
    const ref = { name: 'typo.heading', type: 'typography' } as const;

    doc.labeledTransact('apply', () => expect(applyVariable(node.id, ref)).toBe(true));

    const updated = graph.getNode(node.id)!;
    const bindings = updated.components.variableBindings!.bindings;
    // All 8 text-field keys bound.
    for (const field of [
      'fontFamily',
      'fontSize',
      'fontWeight',
      'lineHeight',
      'letterSpacing',
      'paragraphSpacing',
      'textCase',
      'textDecoration',
    ]) {
      expect(bindings[`text:${field}`]?.variablePath).toBe('typo.heading');
      expect(bindings[`text:${field}`]?.subField).toBe(field);
    }
    // Resolved sub-values written into the text component.
    const text = updated.components.text!;
    expect(text.fontFamily).toBe('Inter');
    expect(text.fontSize).toBe(32);
    expect(text.fontWeight).toBe(700);
    expect(text.lineHeight).toBe(40);
    expect(text.letterSpacing).toBe(0.5);
  });

  it('canApplyVariable returns false on non-text nodes', async () => {
    const { doc, graph } = await setup();
    const rect = createNode('rect');
    doc.labeledTransact('add node', () => graph.addNode(rect));
    expect(canApplyVariable(rect.id, { name: 'typo.x', type: 'typography' })).toBe(false);
  });

  it('removeVariable unbinds every sub-field', async () => {
    const { doc, graph } = await setup();
    const node = createNode('text');
    doc.labeledTransact('add node', () => graph.addNode(node));
    addVariable(doc, 'typo', {
      name: 't.x',
      type: 'typography',
      value: {
        kind: 'raw',
        value: {
          fontFamily: { kind: 'raw', value: 'Inter' },
          fontSize: { kind: 'raw', value: 16 },
          fontWeight: { kind: 'raw', value: 400 },
          lineHeight: { kind: 'raw', value: 20 },
          letterSpacing: { kind: 'raw', value: 0 },
        },
      } as Variable['value'],
    });
    const ref = { name: 't.x', type: 'typography' } as const;

    doc.labeledTransact('apply', () => applyVariable(node.id, ref));
    expect(isVariableApplied(node.id, ref)).toBe(true);

    doc.labeledTransact('remove', () => removeVariable(node.id, ref));
    expect(isVariableApplied(node.id, ref)).toBe(false);
    expect(graph.getNode(node.id)!.components.variableBindings).toBeUndefined();
  });
});

describe('applyVariable — border (composite fanout to first stroke)', () => {
  it('binds stroke paint + width and writes resolved values', async () => {
    const { doc, graph } = await setup();
    const node = createNode('rect', undefined, {
      strokes: {
        strokes: [
          {
            referenceId: 'stroke-A',
            paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
            width: 1,
            opacity: 1,
            position: 'center',
            visible: true,
            blendMode: 'normal',
          },
        ],
      },
    });
    doc.labeledTransact('add node', () => graph.addNode(node));
    addVariable(doc, 'borders', {
      name: 'border.thick',
      type: 'border',
      value: {
        kind: 'raw',
        value: {
          color: { kind: 'raw', value: { r: 1, g: 0, b: 0, a: 1 } },
          width: { kind: 'raw', value: 4 },
          style: 'solid',
        },
      } as Variable['value'],
    });

    doc.labeledTransact('apply', () =>
      expect(applyVariable(node.id, { name: 'border.thick', type: 'border' })).toBe(true),
    );

    const stroke = graph.getNode(node.id)!.components.strokes!.strokes[0]!;
    expect(stroke.paint).toEqual({ type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } });
    expect(stroke.width).toBe(4);

    const bindings = graph.getNode(node.id)!.components.variableBindings!.bindings;
    expect(bindings['stroke:stroke-A:paint']?.variablePath).toBe('border.thick');
    expect(bindings['stroke:stroke-A:width']?.variablePath).toBe('border.thick');
  });

  it('canApplyVariable returns false on a node with no strokes', async () => {
    const { doc, graph } = await setup();
    const node = createNode('rect');
    doc.labeledTransact('add node', () => graph.addNode(node));
    expect(canApplyVariable(node.id, { name: 'b', type: 'border' })).toBe(false);
  });
});

describe('applyVariable — boxShadow (composite fanout to first effect)', () => {
  it('binds 5 effect fields and writes resolved sub-values', async () => {
    const { doc, graph } = await setup();
    const node = createNode('rect', undefined, {
      effects: {
        effects: [
          {
            referenceId: 'effect-A',
            type: 'drop-shadow',
            color: { r: 0, g: 0, b: 0, a: 0.25 },
            offset: { x: 0, y: 4 },
            blur: 8,
            radius: 8,
            spread: 0,
            visible: true,
          },
        ],
      },
    });
    doc.labeledTransact('add node', () => graph.addNode(node));
    addVariable(doc, 'shadows', {
      name: 'sh.lg',
      type: 'boxShadow',
      value: {
        kind: 'raw',
        value: {
          x: { kind: 'raw', value: 2 },
          y: { kind: 'raw', value: 6 },
          blur: { kind: 'raw', value: 12 },
          spread: { kind: 'raw', value: 1 },
          color: { kind: 'raw', value: { r: 0, g: 0, b: 0, a: 0.4 } },
          type: 'dropShadow',
        },
      } as Variable['value'],
    });

    doc.labeledTransact('apply', () =>
      applyVariable(node.id, { name: 'sh.lg', type: 'boxShadow' }),
    );

    const effect = graph.getNode(node.id)!.components.effects!.effects[0]!;
    expect(effect.offset).toEqual({ x: 2, y: 6 });
    expect(effect.radius).toBe(12);
    expect(effect.spread).toBe(1);
    expect(effect.color).toEqual({ r: 0, g: 0, b: 0, a: 0.4 });
  });
});

describe('applyVariable — composition (dynamic key-aware fanout)', () => {
  it('maps known keys to atomic targets and skips unknown ones', async () => {
    const { doc, graph } = await setup();
    const node = createNode('rect', undefined, {
      fills: {
        fills: [
          {
            referenceId: 'fill-A',
            paint: { type: 'solid', color: { r: 1, g: 1, b: 1, a: 1 } },
            opacity: 1,
            visible: true,
            blendMode: 'normal',
          },
        ],
      },
      cornerRadius: { cornerRadius: 0 },
    });
    doc.labeledTransact('add node', () => graph.addNode(node));
    addVariable(doc, 'comp', {
      name: 'card.style',
      type: 'composition',
      value: {
        kind: 'raw',
        value: {
          fill: { kind: 'raw', value: { r: 0.9, g: 0.9, b: 0.9, a: 1 } },
          opacity: { kind: 'raw', value: 0.8 },
          borderRadius: { kind: 'raw', value: 12 },
          mysteryProp: { kind: 'raw', value: 999 }, // unknown — skipped
        },
      } as Variable['value'],
    });

    doc.labeledTransact('apply', () =>
      expect(applyVariable(node.id, { name: 'card.style', type: 'composition' })).toBe(true),
    );

    const updated = graph.getNode(node.id)!;
    expect(updated.components.fills!.fills[0]!.paint).toEqual({
      type: 'solid',
      color: { r: 0.9, g: 0.9, b: 0.9, a: 1 },
    });
    expect(updated.components.appearance.opacity).toBe(0.8);
    expect(updated.components.cornerRadius!.cornerRadius).toBe(12);

    const bindings = updated.components.variableBindings!.bindings;
    // 3 known keys bound, mysteryProp skipped.
    expect(Object.keys(bindings).filter((k) => bindings[k]!.variablePath === 'card.style')).toHaveLength(3);
    expect(bindings['fill:fill-A:paint']?.subField).toBe('fill');
    expect(bindings['appearance:opacity']?.subField).toBe('opacity');
    expect(bindings['cornerRadius:all']?.subField).toBe('borderRadius');
  });

  it('removeVariable cleans up every composition sub-binding (no value lookup needed)', async () => {
    const { doc, graph } = await setup();
    const node = createNode('rect', undefined, {
      fills: {
        fills: [
          {
            referenceId: 'fill-A',
            paint: { type: 'solid', color: { r: 1, g: 1, b: 1, a: 1 } },
            opacity: 1,
            visible: true,
            blendMode: 'normal',
          },
        ],
      },
    });
    doc.labeledTransact('add node', () => graph.addNode(node));
    addVariable(doc, 'comp', {
      name: 'c.x',
      type: 'composition',
      value: {
        kind: 'raw',
        value: {
          fill: { kind: 'raw', value: { r: 0, g: 0, b: 0, a: 1 } },
          opacity: { kind: 'raw', value: 0.5 },
        },
      } as Variable['value'],
    });
    const ref = { name: 'c.x', type: 'composition' } as const;

    doc.labeledTransact('apply', () => applyVariable(node.id, ref));
    expect(isVariableApplied(node.id, ref)).toBe(true);

    doc.labeledTransact('remove', () => removeVariable(node.id, ref));
    expect(isVariableApplied(node.id, ref)).toBe(false);
    expect(graph.getNode(node.id)!.components.variableBindings).toBeUndefined();
  });
});

describe('clearBindingAt — atomic single-target detach', () => {
  it('drops a single binding without needing variable info', async () => {
    const { doc, graph } = await setup();
    const node = createNode('rect', undefined, {
      fills: {
        fills: [
          {
            referenceId: 'fill-A',
            paint: { type: 'solid', color: { r: 1, g: 1, b: 1, a: 1 } },
            opacity: 1,
            visible: true,
            blendMode: 'normal',
          },
        ],
      },
    });
    doc.labeledTransact('add node', () => graph.addNode(node));
    addVariable(doc, 'colors', {
      name: 'c.x',
      type: 'color',
      value: { kind: 'raw', value: { r: 0, g: 0, b: 0, a: 1 } } as Variable['value'],
    });
    doc.labeledTransact('apply', () => applyVariable(node.id, { name: 'c.x', type: 'color' }));
    expect(graph.getNode(node.id)!.components.variableBindings?.bindings['fill:fill-A:paint']).toBeDefined();

    doc.labeledTransact('clear', () =>
      clearBindingAt(node.id, { kind: 'fill', fillKey: 'fill-A', field: 'paint' }),
    );
    expect(graph.getNode(node.id)!.components.variableBindings).toBeUndefined();
  });
});
