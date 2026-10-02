import { describe, it, expect } from 'vitest';
import {
  AUTO_FITTING_COMPONENTS,
  COMPONENT_CONFIG,
  COMPONENTS_WITH_VALIDATORS,
  INERT_COMPONENTS,
  PARENT_RESTRICTING_COMPONENTS,
} from '../../../src/nodes/typeConfig/componentRegistry';

describe('COMPONENT_CONFIG', () => {
  it('data-carrier components have defaults', () => {
    const carrierDefaults = {
      inertContainer: false,
      autoFitsToChildren: false,
      autoFitPadding: 0,
      constrainsChildren: true,
      reparentable: true,
      acceptsChildren: 'any',
      validate: null,
      hoverBehaviorOverride: null,
      suppressesHoverOverride: false,
    };
    expect(COMPONENT_CONFIG.transform).toEqual({
      ...carrierDefaults,
      allowedNodeTypes: null,
    });
    expect(COMPONENT_CONFIG.exportSettings).toEqual({
      ...carrierDefaults,
      allowedNodeTypes: null,
    });
    expect(COMPONENT_CONFIG.fills).toEqual({
      ...carrierDefaults,
      allowedNodeTypes: expect.arrayContaining(['rect']),
    });
    expect(COMPONENT_CONFIG.text).toEqual({
      ...carrierDefaults,
      allowedNodeTypes: ['text'],
    });
  });

  it('componentSet is inert, auto-fits to children, and has a validate enforcing own-variants restriction', () => {
    expect(COMPONENT_CONFIG.componentSet.inertContainer).toBe(true);
    expect(COMPONENT_CONFIG.componentSet.autoFitsToChildren).toBe(true);
    expect(COMPONENT_CONFIG.componentSet.constrainsChildren).toBe(false);
    expect(typeof COMPONENT_CONFIG.componentSet.validate).toBe('function');
  });

  it('instance accepts no children (read-only)', () => {
    expect(COMPONENT_CONFIG.instance.acceptsChildren).toBe('none');
  });

  it('instance has a validate enforcing cycle prevention', () => {
    expect(typeof COMPONENT_CONFIG.instance.validate).toBe('function');
  });

  it('componentVariant has a validate enforcing its componentSet parent', () => {
    expect(typeof COMPONENT_CONFIG.componentVariant.validate).toBe('function');
    expect(COMPONENT_CONFIG.componentVariant.reparentable).toBe(false);
  });
});

describe('Precomputed indices', () => {
  it('INERT_COMPONENTS contains only componentSet', () => {
    expect([...INERT_COMPONENTS]).toEqual(['componentSet']);
  });

  it('AUTO_FITTING_COMPONENTS contains only componentSet', () => {
    expect([...AUTO_FITTING_COMPONENTS]).toEqual(['componentSet']);
  });

  it('PARENT_RESTRICTING_COMPONENTS contains only instance (acceptsChildren: none)', () => {
    expect([...PARENT_RESTRICTING_COMPONENTS]).toEqual(['instance']);
  });

  it('COMPONENTS_WITH_VALIDATORS contains all 3 behavioral markers', () => {
    expect([...COMPONENTS_WITH_VALIDATORS].sort()).toEqual([
      'componentSet',
      'componentVariant',
      'instance',
    ]);
  });
});
