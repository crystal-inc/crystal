import { describe, expect, it } from 'vitest';
import {
  nodeImageKeys,
  nodeImageKeysOfText,
  nodeImageSources,
} from '../../src/nodes/imageKeys';
import { createTestNode } from '../../src/testing';
import type { InstancePropertyOverride } from '../../src/scene/componentIdentity';

function instanceOverriding(src: string) {
  const node = createTestNode('frame');
  const override = {
    layerPath: ['layer-1'],
    property: { kind: 'component-field', component: 'image', path: ['src'] },
    value: { kind: 'value', value: src },
  } as unknown as InstancePropertyOverride;
  return {
    ...node,
    components: {
      ...node.components,
      instanceOverrides: { properties: [override] },
    },
  };
}

describe('node image sources', () => {
  it('counts an image layer source an instance override draws', () => {
    const key = 'a'.repeat(64);
    expect(nodeImageSources(instanceOverriding(key))).toEqual([key]);
    expect(nodeImageKeys(instanceOverriding(key))).toEqual([key]);
  });

  it('keeps an inline override source out of the content-addressed keys', () => {
    const inline = 'data:image/png;base64,AAAA';
    expect(nodeImageSources(instanceOverriding(inline))).toEqual([inline]);
    expect(nodeImageKeys(instanceOverriding(inline))).toEqual([]);
    expect(nodeImageSources(instanceOverriding(''))).toEqual([]);
  });

  it("leaves override images out of a node's own images", () => {
    const key = 'b'.repeat(64);
    const node = instanceOverriding(key);
    expect(nodeImageKeysOfText(node, undefined, { overrides: false })).toEqual(
      [],
    );
    expect(nodeImageKeysOfText(node, undefined)).toEqual([key]);
  });
});
