import { describe, it, expect } from 'vitest';
import {
  componentPrefixOf,
  SYS_ID,
  TRANSFORM_X,
  APPEARANCE_OPACITY,
  FILLS,
  VALUE_SOURCES,
  CORNER_RADIUS,
  EXT,
} from '../../src/scene/keys';

describe('sceneKeys', () => {
  it('exposes stable key constants', () => {
    expect(SYS_ID).toBe('sys:id');
    expect(TRANSFORM_X).toBe('transform:x');
    expect(APPEARANCE_OPACITY).toBe('appearance:opacity');
    expect(FILLS).toBe('fills');
    expect(VALUE_SOURCES).toBe('valueSources');
    expect(CORNER_RADIUS).toBe('cornerRadius');
    expect(EXT).toBe('ext');
  });

  describe('componentPrefixOf', () => {
    it('maps prefixed keys to component names', () => {
      expect(componentPrefixOf('transform:x')).toBe('transform');
      expect(componentPrefixOf('appearance:opacity')).toBe('appearance');
      expect(componentPrefixOf('text:fontSize')).toBe('text');
      expect(componentPrefixOf('image:src')).toBe('image');
      expect(componentPrefixOf('endpoints:start')).toBe('endpoints');
      expect(componentPrefixOf('cornerSmoothing:cornerSmoothing')).toBe(
        'cornerSmoothing',
      );
      expect(componentPrefixOf('children:clip')).toBe('children');
    });

    it('maps bare collection keys to component names', () => {
      expect(componentPrefixOf('fills')).toBe('fills');
      expect(componentPrefixOf('strokes')).toBe('strokes');
      expect(componentPrefixOf('effects')).toBe('effects');
      expect(componentPrefixOf('points')).toBe('points');
      expect(componentPrefixOf('path')).toBe('path');
      expect(componentPrefixOf('valueSources')).toBe('valueSources');
      expect(componentPrefixOf('themeOverrides')).toBe('themeOverrides');
      // The legacy key is not a component prefix any more.
      expect(componentPrefixOf('modeOverrides')).toBeNull();
      expect(componentPrefixOf('variableModeOverrides')).toBeNull();
      expect(componentPrefixOf('cornerRadius')).toBe('cornerRadius');
    });

    it('returns null for sys / ext / unknown keys', () => {
      expect(componentPrefixOf('sys:id')).toBeNull();
      expect(componentPrefixOf('sys:parentId')).toBeNull();
      expect(componentPrefixOf('ext')).toBeNull();
      expect(componentPrefixOf('bogus')).toBeNull();
      expect(componentPrefixOf('unknown:x')).toBeNull();
    });
  });
});
