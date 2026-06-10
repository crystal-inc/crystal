import { describe, it, expect, beforeEach } from 'vitest';
import { createNode } from '../../src/nodes/factory';
import { cloneNode } from '../../src/nodes/clone';
import { hasComponent } from '../../src/nodes/guards';
import {
  getParentingConfig,
  getGeometryConfig,
  getAutoLayoutConfig,
  canAcceptChild,
} from '../../src/nodes/typeConfig/accessors';
import { NODE_TYPE_CONFIG } from '../../src/nodes/typeConfig/typeRegistry';
import { createStandaloneSceneGraph } from '../../src/testing';
import { setIdGenerator } from '@repo/shared';

describe('boolean_operation node type', () => {
  let counter = 0;
  beforeEach(() => {
    counter = 0;
    setIdGenerator(() => `test_${++counter}`);
  });

  describe('factory', () => {
    it('createNode produces booleanOperation, children, transform, appearance', () => {
      const node = createNode('boolean_operation');
      expect(node.type).toBe('boolean_operation');
      expect(hasComponent(node, 'booleanOperation')).toBe(true);
      if (hasComponent(node, 'booleanOperation')) {
        expect(node.components.booleanOperation.op).toBe('union');
      }
      expect(hasComponent(node, 'children')).toBe(true);
      if (hasComponent(node, 'children')) {
        expect(node.components.children.clipContent).toBe(false);
      }
      expect(node.components.transform).toBeDefined();
      expect(node.components.appearance).toBeDefined();
    });

    it('accepts an op override via init', () => {
      const node = createNode('boolean_operation', { booleanOperation: { op: 'subtract' } });
      expect(node.components.booleanOperation?.op).toBe('subtract');
    });
  });

  describe('typeConfig', () => {
    it('accepts children, is path-primitive, unwrappable, participates in auto-layout', () => {
      const node = createNode('boolean_operation');
      expect(getParentingConfig(node).acceptsChildren).toBe(true);
      expect(getGeometryConfig(node).primitive).toBe('path');
      expect(getParentingConfig(node).unwrappable).toBe(true);
      expect(getAutoLayoutConfig(node).participates).toBe(true);
    });

    it('is registered in NODE_TYPE_CONFIG', () => {
      expect(NODE_TYPE_CONFIG.boolean_operation).toBeDefined();
      expect(NODE_TYPE_CONFIG.boolean_operation.parenting.acceptsChildren).toBe(true);
      expect(NODE_TYPE_CONFIG.boolean_operation.geometry.primitive).toBe('path');
      expect(NODE_TYPE_CONFIG.boolean_operation.parenting.unwrappable).toBe(true);
    });
  });

  describe('CRDT round-trip', () => {
    it('persists booleanOperation through addNode and getNode', () => {
      const graph = createStandaloneSceneGraph();
      const node = createNode('boolean_operation');
      graph.addNode(node);
      const read = graph.getNode(node.id);
      expect(read?.components.booleanOperation?.op).toBe('union');
    });

    it('updateComponent rewrites op and reads back', () => {
      const graph = createStandaloneSceneGraph();
      const node = createNode('boolean_operation');
      graph.addNode(node);
      graph.updateComponent(node.id, 'booleanOperation', { op: 'subtract' });
      expect(graph.getNode(node.id)?.components.booleanOperation?.op).toBe('subtract');
    });

    it('survives remove then re-add (structural recreation)', () => {
      const graph = createStandaloneSceneGraph();
      const node = createNode('boolean_operation', { booleanOperation: { op: 'intersect' } });
      graph.addNode(node);
      graph.removeNode(node.id);
      expect(graph.getNode(node.id)).toBeUndefined();
      graph.addNode(node);
      expect(graph.getNode(node.id)?.components.booleanOperation?.op).toBe('intersect');
    });
  });

  describe('clone', () => {
    it('cloneNode preserves the booleanOperation component', () => {
      const node = createNode('boolean_operation', { booleanOperation: { op: 'exclude' } });
      const clone = cloneNode(node);
      expect(clone.components.booleanOperation?.op).toBe('exclude');
      // independent reference
      expect(clone.components.booleanOperation).not.toBe(node.components.booleanOperation);
    });
  });

  describe('parenting', () => {
    it('canAcceptChild accepts a rect operand', () => {
      const boolNode = createNode('boolean_operation');
      const rect = createNode('rect');
      expect(canAcceptChild(boolNode, rect)).toBe(true);
    });

    it('operands can be reparented into it via moveNode', () => {
      const graph = createStandaloneSceneGraph();
      const boolNode = createNode('boolean_operation');
      const rect = createNode('rect');
      graph.addNode(boolNode);
      graph.addNode(rect);
      graph.moveNode(rect.id, boolNode.id);
      expect(graph.getChildIds(boolNode.id)).toContain(rect.id);
      expect(graph.getNode(rect.id)?.parentId).toBe(boolNode.id);
    });
  });
});
