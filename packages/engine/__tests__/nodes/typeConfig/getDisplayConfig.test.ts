import { describe, it, expect } from 'vitest';
import { getDisplayConfig } from '../../../src/nodes/typeConfig/accessors';
import { createTestNode } from '../../../src/testing';

describe('getDisplayConfig', () => {
  it('frame defaults to 11px container label', () => {
    const node = createTestNode('frame', {});
    expect(getDisplayConfig(node).containerLabelFontSizePx).toBe(11);
  });

  it('section overrides to 12px container label', () => {
    const node = createTestNode('section', {});
    expect(getDisplayConfig(node).containerLabelFontSizePx).toBe(12);
  });

  it('non-container types still have the default', () => {
    const node = createTestNode('rect', {});
    expect(getDisplayConfig(node).containerLabelFontSizePx).toBe(11);
  });
});

describe('getDisplayConfig.hidesChildContainerLabels', () => {
  it('frame hides children container labels', () => {
    const node = createTestNode('frame', {});
    expect(getDisplayConfig(node).hidesChildContainerLabels).toBe(true);
  });

  it('section does not hide children container labels', () => {
    const node = createTestNode('section', {});
    expect(getDisplayConfig(node).hidesChildContainerLabels).toBe(false);
  });

  it('non-container types keep the default false', () => {
    const node = createTestNode('rect', {});
    expect(getDisplayConfig(node).hidesChildContainerLabels).toBe(false);
  });
});

describe('getDisplayConfig.showsContainerLabel', () => {
  it('frame shows a container label (default true)', () => {
    const node = createTestNode('frame', {});
    expect(getDisplayConfig(node).showsContainerLabel).toBe(true);
  });

  it('section shows a container label', () => {
    const node = createTestNode('section', {});
    expect(getDisplayConfig(node).showsContainerLabel).toBe(true);
  });

  it('group is box-less → shows no container label', () => {
    const node = createTestNode('group', {});
    expect(getDisplayConfig(node).showsContainerLabel).toBe(false);
  });
});

describe('container label style', () => {
  it('names a section in a pill and every other container in plain text', () => {
    expect(
      getDisplayConfig(createTestNode('section', {})).containerLabelStyle,
    ).toBe('pill');
    expect(
      getDisplayConfig(createTestNode('frame', {})).containerLabelStyle,
    ).toBe('text');
  });
});
