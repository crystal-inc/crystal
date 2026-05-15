import { describe, it, expect } from 'vitest';
import {
  COMPONENT_CONFIG,
  COMPONENTS_WITH_VALIDATORS,
  PARENT_RESTRICTING_COMPONENTS,
  PARENT_REQUIRING_COMPONENTS,
  INERT_COMPONENTS,
} from '../../../src/nodes/typeConfig/componentRegistry';

describe('COMPONENT_CONFIG', () => {
  it('data-carrier components have defaults', () => {
    expect(COMPONENT_CONFIG.transform).toEqual({ inertContainer: false, acceptsChildren: 'any', requiresParent: null, validate: null });
    expect(COMPONENT_CONFIG.fills).toEqual({ inertContainer: false, acceptsChildren: 'any', requiresParent: null, validate: null });
    expect(COMPONENT_CONFIG.text).toEqual({ inertContainer: false, acceptsChildren: 'any', requiresParent: null, validate: null });
  });

  it('componentSet is inert and accepts only own variants', () => {
    expect(COMPONENT_CONFIG.componentSet.inertContainer).toBe(true);
    expect(COMPONENT_CONFIG.componentSet.acceptsChildren).toBe('own-variants');
  });

  it('instance accepts no children (read-only)', () => {
    expect(COMPONENT_CONFIG.instance.acceptsChildren).toBe('none');
  });

  it('component (variant marker) requires componentSet parent with skipIfSelfHas exception', () => {
    expect(COMPONENT_CONFIG.component.requiresParent).toEqual({
      hasComponent: 'componentSet',
      skipIfSelfHas: 'componentSet',
    });
  });
});

describe('Precomputed indices', () => {
  it('PARENT_RESTRICTING_COMPONENTS contains only componentSet and instance', () => {
    expect([...PARENT_RESTRICTING_COMPONENTS].sort()).toEqual(['componentSet', 'instance']);
  });

  it('PARENT_REQUIRING_COMPONENTS contains only component', () => {
    expect([...PARENT_REQUIRING_COMPONENTS]).toEqual(['component']);
  });

  it('INERT_COMPONENTS contains only componentSet', () => {
    expect([...INERT_COMPONENTS]).toEqual(['componentSet']);
  });

  it('COMPONENTS_WITH_VALIDATORS contains only instance', () => {
    expect([...COMPONENTS_WITH_VALIDATORS]).toEqual(['instance']);
  });
});
