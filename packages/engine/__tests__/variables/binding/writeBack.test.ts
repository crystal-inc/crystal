import { describe, it, expect } from 'vitest';
import { writeResolvedValue } from '../../../src/variables/binding/writeBack';
import { SceneGraph } from '../../../src/scene/SceneGraph';
import { createNode } from '../../../src/nodes/factory';
import type { RGBA } from '@repo/paint';

function addRect(graph: SceneGraph) {
  const node = createNode('rect', { x: 10, y: 20, width: 100, height: 50 });
  graph.addNode(node);
  return node.id;
}

function addText(graph: SceneGraph) {
  const node = createNode('text', { x: 0, y: 0, width: 200, height: 40 });
  graph.addNode(node);
  return node.id;
}

const RED: RGBA = { r: 1, g: 0, b: 0, a: 1 };

describe('writeResolvedValue', () => {
  describe('transform', () => {
    it('writes width', () => {
      const graph = new SceneGraph();
      const id = addRect(graph);
      writeResolvedValue(graph, id, { kind: 'transform', field: 'width' }, 250);
      expect(graph.getNode(id)?.components.transform.width).toBe(250);
    });

    it('writes x', () => {
      const graph = new SceneGraph();
      const id = addRect(graph);
      writeResolvedValue(graph, id, { kind: 'transform', field: 'x' }, 42);
      expect(graph.getNode(id)?.components.transform.x).toBe(42);
    });
  });

  describe('appearance', () => {
    it('writes opacity', () => {
      const graph = new SceneGraph();
      const id = addRect(graph);
      writeResolvedValue(graph, id, { kind: 'appearance', field: 'opacity' }, 0.5);
      expect(graph.getNode(id)?.components.appearance.opacity).toBe(0.5);
    });
  });

  describe('appearance-visibility', () => {
    it('writes visible', () => {
      const graph = new SceneGraph();
      const id = addRect(graph);
      writeResolvedValue(graph, id, { kind: 'appearance-visibility' }, false);
      expect(graph.getNode(id)?.components.appearance.visible).toBe(false);
    });
  });

  describe('fill', () => {
    it('writes paint as solid color by referenceId', () => {
      const graph = new SceneGraph();
      const id = addRect(graph);
      graph.updateComponent(id, 'fills', {
        fills: [
          { paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, opacity: 1, visible: true, referenceId: 'f1' },
        ],
      });

      writeResolvedValue(graph, id, { kind: 'fill', fillKey: 'f1', field: 'paint' }, RED);

      const fill = graph.getNode(id)?.components.fills?.fills[0];
      expect(fill?.paint).toEqual({ type: 'solid', color: RED });
    });

    it('writes fill opacity by referenceId', () => {
      const graph = new SceneGraph();
      const id = addRect(graph);
      graph.updateComponent(id, 'fills', {
        fills: [
          { paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, opacity: 1, visible: true, referenceId: 'f1' },
        ],
      });

      writeResolvedValue(graph, id, { kind: 'fill', fillKey: 'f1', field: 'opacity' }, 0.3);

      expect(graph.getNode(id)?.components.fills?.fills[0]?.opacity).toBe(0.3);
    });

    it('does not change fills without matching referenceId', () => {
      const graph = new SceneGraph();
      const id = addRect(graph);
      const originalFill = { paint: { type: 'solid' as const, color: { r: 0, g: 0, b: 0, a: 1 } }, opacity: 1, visible: true, referenceId: 'f2' };
      graph.updateComponent(id, 'fills', { fills: [originalFill] });

      writeResolvedValue(graph, id, { kind: 'fill', fillKey: 'f1', field: 'paint' }, RED);

      const fill = graph.getNode(id)?.components.fills?.fills[0];
      expect(fill?.paint).toEqual(originalFill.paint);
    });
  });

  describe('stroke', () => {
    it('writes stroke paint by referenceId', () => {
      const graph = new SceneGraph();
      const id = addRect(graph);
      graph.updateComponent(id, 'strokes', {
        strokes: [
          { paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, width: 1, opacity: 1, position: 'center' as const, visible: true, referenceId: 's1' },
        ],
      });

      writeResolvedValue(graph, id, { kind: 'stroke', strokeKey: 's1', field: 'paint' }, RED);

      const stroke = graph.getNode(id)?.components.strokes?.strokes[0];
      expect(stroke?.paint).toEqual({ type: 'solid', color: RED });
    });

    it('writes stroke width by referenceId', () => {
      const graph = new SceneGraph();
      const id = addRect(graph);
      graph.updateComponent(id, 'strokes', {
        strokes: [
          { paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, width: 1, opacity: 1, position: 'center' as const, visible: true, referenceId: 's1' },
        ],
      });

      writeResolvedValue(graph, id, { kind: 'stroke', strokeKey: 's1', field: 'width' }, 5);

      expect(graph.getNode(id)?.components.strokes?.strokes[0]?.width).toBe(5);
    });

    it('writes stroke opacity by referenceId', () => {
      const graph = new SceneGraph();
      const id = addRect(graph);
      graph.updateComponent(id, 'strokes', {
        strokes: [
          { paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, width: 1, opacity: 1, position: 'center' as const, visible: true, referenceId: 's1' },
        ],
      });

      writeResolvedValue(graph, id, { kind: 'stroke', strokeKey: 's1', field: 'opacity' }, 0.7);

      expect(graph.getNode(id)?.components.strokes?.strokes[0]?.opacity).toBe(0.7);
    });
  });

  describe('effect', () => {
    it('writes effect color by referenceId', () => {
      const graph = new SceneGraph();
      const id = addRect(graph);
      graph.updateComponent(id, 'effects', {
        effects: [
          { type: 'dropShadow', visible: true, radius: 4, color: { r: 0, g: 0, b: 0, a: 0.25 }, offset: { x: 0, y: 4 }, referenceId: 'e1' },
        ],
      });

      writeResolvedValue(graph, id, { kind: 'effect', effectKey: 'e1', field: 'color' }, RED);

      expect(graph.getNode(id)?.components.effects?.effects[0]?.color).toEqual(RED);
    });

    it('writes effect radius by referenceId', () => {
      const graph = new SceneGraph();
      const id = addRect(graph);
      graph.updateComponent(id, 'effects', {
        effects: [
          { type: 'dropShadow', visible: true, radius: 4, referenceId: 'e1' },
        ],
      });

      writeResolvedValue(graph, id, { kind: 'effect', effectKey: 'e1', field: 'radius' }, 12);

      expect(graph.getNode(id)?.components.effects?.effects[0]?.radius).toBe(12);
    });

    it('writes effect offsetX by referenceId', () => {
      const graph = new SceneGraph();
      const id = addRect(graph);
      graph.updateComponent(id, 'effects', {
        effects: [
          { type: 'dropShadow', visible: true, radius: 4, offset: { x: 0, y: 4 }, referenceId: 'e1' },
        ],
      });

      writeResolvedValue(graph, id, { kind: 'effect', effectKey: 'e1', field: 'offsetX' }, 10);

      const effect = graph.getNode(id)?.components.effects?.effects[0];
      expect(effect?.offset?.x).toBe(10);
      expect(effect?.offset?.y).toBe(4);
    });

    it('writes effect offsetY with no existing offset (defaults x to 0)', () => {
      const graph = new SceneGraph();
      const id = addRect(graph);
      graph.updateComponent(id, 'effects', {
        effects: [
          { type: 'blur', visible: true, radius: 4, referenceId: 'e1' },
        ],
      });

      writeResolvedValue(graph, id, { kind: 'effect', effectKey: 'e1', field: 'offsetY' }, 8);

      const effect = graph.getNode(id)?.components.effects?.effects[0];
      expect(effect?.offset).toEqual({ x: 0, y: 8 });
    });

    it('writes effect spread by referenceId', () => {
      const graph = new SceneGraph();
      const id = addRect(graph);
      graph.updateComponent(id, 'effects', {
        effects: [
          { type: 'dropShadow', visible: true, radius: 4, referenceId: 'e1' },
        ],
      });

      writeResolvedValue(graph, id, { kind: 'effect', effectKey: 'e1', field: 'spread' }, 3);

      expect(graph.getNode(id)?.components.effects?.effects[0]?.spread).toBe(3);
    });

    it('does not change effects without matching referenceId', () => {
      const graph = new SceneGraph();
      const id = addRect(graph);
      graph.updateComponent(id, 'effects', {
        effects: [
          { type: 'dropShadow', visible: true, radius: 4, referenceId: 'e2' },
        ],
      });

      writeResolvedValue(graph, id, { kind: 'effect', effectKey: 'e1', field: 'radius' }, 99);

      expect(graph.getNode(id)?.components.effects?.effects[0]?.radius).toBe(4);
    });
  });

  describe('cornerRadius', () => {
    it('writes all as number', () => {
      const graph = new SceneGraph();
      const id = addRect(graph);

      writeResolvedValue(graph, id, { kind: 'cornerRadius', field: 'all' }, 16);

      expect(graph.getNode(id)?.components.cornerRadius?.cornerRadius).toBe(16);
    });

    it('converts number to tuple when writing individual corner', () => {
      const graph = new SceneGraph();
      const id = addRect(graph);
      // Explicitly set to a known number value (defaults may be shared/mutated)
      graph.updateComponent(id, 'cornerRadius', { cornerRadius: 0 });

      writeResolvedValue(graph, id, { kind: 'cornerRadius', field: 'topLeft' }, 8);

      expect(graph.getNode(id)?.components.cornerRadius?.cornerRadius).toEqual([8, 0, 0, 0]);
    });

    it('preserves existing tuple when writing individual corner', () => {
      const graph = new SceneGraph();
      const id = addRect(graph);
      graph.updateComponent(id, 'cornerRadius', { cornerRadius: [4, 8, 12, 16] });

      writeResolvedValue(graph, id, { kind: 'cornerRadius', field: 'bottomRight' }, 99);

      expect(graph.getNode(id)?.components.cornerRadius?.cornerRadius).toEqual([4, 8, 99, 16]);
    });

    it('writes topRight corner', () => {
      const graph = new SceneGraph();
      const id = addRect(graph);
      graph.updateComponent(id, 'cornerRadius', { cornerRadius: 5 });

      writeResolvedValue(graph, id, { kind: 'cornerRadius', field: 'topRight' }, 20);

      expect(graph.getNode(id)?.components.cornerRadius?.cornerRadius).toEqual([5, 20, 5, 5]);
    });

    it('writes bottomLeft corner', () => {
      const graph = new SceneGraph();
      const id = addRect(graph);
      graph.updateComponent(id, 'cornerRadius', { cornerRadius: 0 });

      writeResolvedValue(graph, id, { kind: 'cornerRadius', field: 'bottomLeft' }, 10);

      expect(graph.getNode(id)?.components.cornerRadius?.cornerRadius).toEqual([0, 0, 0, 10]);
    });
  });

  describe('text', () => {
    it('writes fontSize', () => {
      const graph = new SceneGraph();
      const id = addText(graph);

      writeResolvedValue(graph, id, { kind: 'text', field: 'fontSize' }, 24);

      expect(graph.getNode(id)?.components.text?.fontSize).toBe(24);
    });

    it('writes content', () => {
      const graph = new SceneGraph();
      const id = addText(graph);

      writeResolvedValue(graph, id, { kind: 'text', field: 'content' }, 'Hello');

      expect(graph.getNode(id)?.components.text?.content).toBe('Hello');
    });

    it('maps textCase to textTransform', () => {
      const graph = new SceneGraph();
      const id = addText(graph);

      writeResolvedValue(graph, id, { kind: 'text', field: 'textCase' }, 'uppercase');

      expect(graph.getNode(id)?.components.text?.textTransform).toBe('uppercase');
    });

    it('writes fontFamily', () => {
      const graph = new SceneGraph();
      const id = addText(graph);

      writeResolvedValue(graph, id, { kind: 'text', field: 'fontFamily' }, 'Roboto');

      expect(graph.getNode(id)?.components.text?.fontFamily).toBe('Roboto');
    });
  });

  describe('edge cases', () => {
    it('is a no-op for missing node', () => {
      const graph = new SceneGraph();
      // Should not throw
      writeResolvedValue(graph, 'nonexistent', { kind: 'transform', field: 'width' }, 100);
    });

    it('is a no-op for fill target on node without fills', () => {
      const graph = new SceneGraph();
      const node = createNode('line', { x: 0, y: 0, width: 100, height: 0 });
      graph.addNode(node);
      const v = graph.getVersion();

      writeResolvedValue(graph, node.id, { kind: 'fill', fillKey: 'f1', field: 'paint' }, RED);

      // Version unchanged means no updateComponent was called
      expect(graph.getVersion()).toBe(v);
    });

    it('is a no-op for stroke target on node without strokes', () => {
      const graph = new SceneGraph();
      const node = createNode('text', { x: 0, y: 0, width: 100, height: 40 });
      graph.addNode(node);
      const v = graph.getVersion();

      writeResolvedValue(graph, node.id, { kind: 'stroke', strokeKey: 's1', field: 'width' }, 5);

      expect(graph.getVersion()).toBe(v);
    });

    it('is a no-op for effect target on node without effects component', () => {
      const graph = new SceneGraph();
      // Create a node and manually remove effects
      const node = createNode('rect', { x: 0, y: 0, width: 100, height: 50 });
      graph.addNode(node);
      graph.removeComponent(node.id, 'effects');
      const v = graph.getVersion();

      writeResolvedValue(graph, node.id, { kind: 'effect', effectKey: 'e1', field: 'radius' }, 10);

      expect(graph.getVersion()).toBe(v);
    });
  });
});
