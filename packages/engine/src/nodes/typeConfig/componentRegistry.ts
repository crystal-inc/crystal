import { deepClone } from '../../utils/clone';
import { deepAssign, type DeepPartial } from '../../utils/merge';
import type { NodeComponents } from '../types';
import { DEFAULT_COMPONENT_CONFIG } from './defaults';
import type { ComponentConfig } from './types';

export function defineComponent(overrides: DeepPartial<ComponentConfig> = {}): ComponentConfig {
  const base = deepClone(DEFAULT_COMPONENT_CONFIG) as ComponentConfig;
  return deepAssign(base, overrides);
}

export const COMPONENT_CONFIG: Record<keyof NodeComponents, ComponentConfig> = {
  // ── Data carriers (no behavior — all defaults) ──
  transform:             defineComponent({}),
  appearance:            defineComponent({}),
  fills:                 defineComponent({}),
  strokes:               defineComponent({}),
  effects:               defineComponent({}),
  cornerRadius:          defineComponent({}),
  cornerSmoothing:       defineComponent({}),
  children:              defineComponent({}),
  text:                  defineComponent({}),
  image:                 defineComponent({}),
  points:                defineComponent({}),
  arrowheads:            defineComponent({}),
  path:                  defineComponent({}),
  layoutChild:           defineComponent({}),
  variableBindings:      defineComponent({}),
  variableModeOverrides: defineComponent({}),

  // ── Behavioral markers ──
  component: defineComponent({
    requiresParent: { hasComponent: 'componentSet', skipIfSelfHas: 'componentSet' },
  }),
  componentSet: defineComponent({
    inertContainer: true,
    acceptsChildren: 'own-variants',
  }),
  instance: defineComponent({
    acceptsChildren: 'none',
  }),
};

const ALL_KEYS = Object.keys(COMPONENT_CONFIG) as (keyof NodeComponents)[];

/** Keys whose entries restrict what children the parent accepts. */
export const PARENT_RESTRICTING_COMPONENTS: ReadonlyArray<keyof NodeComponents> =
  ALL_KEYS.filter((key) => COMPONENT_CONFIG[key].acceptsChildren !== 'any');

/** Keys whose entries impose constraints on the parent of a node. */
export const PARENT_REQUIRING_COMPONENTS: ReadonlyArray<keyof NodeComponents> =
  ALL_KEYS.filter((key) => COMPONENT_CONFIG[key].requiresParent !== null);

/** Keys that make a node inert (snap, hit-test, drop-target skip). */
export const INERT_COMPONENTS: ReadonlyArray<keyof NodeComponents> =
  ALL_KEYS.filter((key) => COMPONENT_CONFIG[key].inertContainer);
