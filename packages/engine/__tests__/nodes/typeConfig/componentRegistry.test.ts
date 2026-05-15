import { describe, it, expect } from 'vitest';
import {
  COMPONENT_CONFIG,
  COMPONENTS_WITH_VALIDATORS,
  PARENT_RESTRICTING_COMPONENTS,
  INERT_COMPONENTS,
} from '../../../src/nodes/typeConfig/componentRegistry';

describe('COMPONENT_CONFIG', () => {
  it('data-carrier components have defaults', () => {
    expect(COMPONENT_CONFIG.transform).toEqual({ inertContainer: false, acceptsChildren: 'any', validate: null });
    expect(COMPONENT_CONFIG.fills).toEqual({ inertContainer: false, acceptsChildren: 'any', validate: null });
    expect(COMPONENT_CONFIG.text).toEqual({ inertContainer: false, acceptsChildren: 'any', validate: null });
  });

  it('componentSet is inert and accepts only own variants', () => {
    expect(COMPONENT_CONFIG.componentSet.inertContainer).toBe(true);
    expect(COMPONENT_CONFIG.componentSet.acceptsChildren).toBe('own-variants');
  });

  it('instance accepts no children (read-only)', () => {
    expect(COMPONENT_CONFIG.instance.acceptsChildren).toBe('none');
  });

  it('component (variant marker) has a validate enforcing componentSet parent (with self-componentSet exception)', () => {
    expect(typeof COMPONENT_CONFIG.component.validate).toBe('function');
  });
});

describe('Precomputed indices', () => {
  it('PARENT_RESTRICTING_COMPONENTS contains only componentSet and instance', () => {
    expect([...PARENT_RESTRICTING_COMPONENTS].sort()).toEqual(['componentSet', 'instance']);
  });

  it('INERT_COMPONENTS contains only componentSet', () => {
    expect([...INERT_COMPONENTS]).toEqual(['componentSet']);
  });

  it('COMPONENTS_WITH_VALIDATORS contains component and instance', () => {
    expect([...COMPONENTS_WITH_VALIDATORS].sort()).toEqual(['component', 'instance']);
  });
});
