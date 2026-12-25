import { componentFieldTarget } from '@repo/engine/nodes';

/** Canonical non-UI property addresses for the prototype operations. */
export const PROTOTYPE_PROPERTY_TARGETS = {
  interactions: componentFieldTarget('prototype', ['interactions']),
  flowStart: componentFieldTarget('prototype', ['flowStart']),
} as const;
