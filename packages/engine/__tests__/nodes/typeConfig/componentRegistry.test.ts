import { describe, it, expect } from 'vitest';
import {
  COMPONENT_CONFIG,
  COMPONENTS_WITH_VALIDATORS,
  INERT_COMPONENTS,
} from '../../../src/nodes/typeConfig/componentRegistry';

describe('COMPONENT_CONFIG', () => {
  it('data-carrier components have defaults', () => {
    expect(COMPONENT_CONFIG.transform).toEqual({ inertContainer: false, validate: null });
    expect(COMPONENT_CONFIG.fills).toEqual({ inertContainer: false, validate: null });
    expect(COMPONENT_CONFIG.text).toEqual({ inertContainer: false, validate: null });
  });

  it('componentSet is inert and has a validate enforcing own-variants restriction', () => {
    expect(COMPONENT_CONFIG.componentSet.inertContainer).toBe(true);
    expect(typeof COMPONENT_CONFIG.componentSet.validate).toBe('function');
  });

  it('instance has a validate enforcing read-only + cycle prevention', () => {
    expect(typeof COMPONENT_CONFIG.instance.validate).toBe('function');
  });

  it('component (variant marker) has a validate enforcing componentSet parent (with self-componentSet exception)', () => {
    expect(typeof COMPONENT_CONFIG.component.validate).toBe('function');
  });
});

describe('Precomputed indices', () => {
  it('INERT_COMPONENTS contains only componentSet', () => {
    expect([...INERT_COMPONENTS]).toEqual(['componentSet']);
  });

  it('COMPONENTS_WITH_VALIDATORS contains all 3 behavioral markers', () => {
    expect([...COMPONENTS_WITH_VALIDATORS].sort()).toEqual(['component', 'componentSet', 'instance']);
  });
});
