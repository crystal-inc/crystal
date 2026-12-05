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

  it('indexes the component markers that participate in container and child policy', () => {
    expect(AUTO_FITTING_COMPONENTS).toEqual(['componentSet']);
    expect(INERT_COMPONENTS).toEqual(['componentSet']);
    expect(PARENT_RESTRICTING_COMPONENTS).toEqual(['instance']);
    expect([...COMPONENTS_WITH_VALIDATORS].sort()).toEqual([
      'componentSet',
      'componentVariant',
      'instance',
    ]);
    expect(COMPONENT_CONFIG.componentVariant.reparentable).toBe(false);
  });
});
