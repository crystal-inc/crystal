import type { BindingTarget } from '@repo/engine/variables';

/**
 * One leg of a composite-variable binding fanout: a `target` slot on the
 * node + the `subField` name that picks the matching property out of the
 * resolved composite value at apply time.
 */
export interface CompositeBindingLeg {
  target: BindingTarget;
  subField: string;
}
