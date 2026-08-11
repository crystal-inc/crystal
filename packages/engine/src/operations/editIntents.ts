import type {
  PropertyTarget,
  PropertyValue,
} from '../nodes/propertySchema/types';
import type { SceneTarget } from '../scene/targets';

export type SetPropertyIntent<
  Property extends PropertyTarget = PropertyTarget,
> = Property extends PropertyTarget
  ? {
      readonly kind: 'set-property';
      readonly target: SceneTarget;
      readonly property: Property;
      readonly value: PropertyValue<Property>;
    }
  : never;

/** Initial semantic edit vocabulary; specialized intents extend this union. */
export type EditIntent = SetPropertyIntent;
