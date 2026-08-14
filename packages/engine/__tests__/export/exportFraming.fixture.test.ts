import { describe, expect, it } from 'vitest';
import { createNode, getExportConfig, NODE_TYPES } from '@repo/engine/nodes';
import fixture from '../../../render-core/tests/fixtures/export_framing.json';

describe('export framing cross-language fixture', () => {
  it('exhaustively pins every engine node type to the shared framing policy', () => {
    expect(fixture.map((entry) => entry.engineNodeType).sort()).toEqual(
      [...NODE_TYPES].sort(),
    );

    for (const nodeType of NODE_TYPES) {
      const entry = fixture.find(
        (candidate) => candidate.engineNodeType === nodeType,
      );
      expect(entry, `missing framing fixture for ${nodeType}`).toBeDefined();
      const node = createNode(nodeType, {
        transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
      });
      expect(getExportConfig(node).framing).toBe(entry!.framing);
    }
  });
});
