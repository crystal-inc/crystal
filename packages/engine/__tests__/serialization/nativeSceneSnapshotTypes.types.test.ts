import { describe, it, expectTypeOf } from 'vitest';
import type {
  ComponentSetComponent,
  InstanceComponent,
  NodeComponents,
  TextComponent,
} from '../../src/nodes/types';
import type {
  NativeSceneNodeComponentsSnapshot,
  NativeSceneReadonly,
  NativeTextComponentSnapshot,
} from '../../src/serialization/nativeSceneSnapshotTypes';

/**
 * `NativeSceneNodeComponentsSnapshot` is the portable projection of
 * `NodeComponents`. A component added to the live model and forgotten in the
 * snapshot is neither a compile error nor a runtime failure on any existing
 * path — the node just loses that component on export. These assertions turn
 * that class of drift into a typecheck failure.
 *
 * The Theme override component deliberately uses its canonical persistence
 * name. Every other component stays derived from the live type.
 */
describe('NativeSceneNodeComponentsSnapshot', () => {
  it('carries every runtime component under its canonical wire name', () => {
    expectTypeOf<
      keyof Omit<NativeSceneNodeComponentsSnapshot, 'themeOverrides'>
    >().toEqualTypeOf<
      keyof Omit<NodeComponents, 'variableModeOverrides'>
    >();
    expectTypeOf<
      NativeSceneNodeComponentsSnapshot['themeOverrides']
    >().toEqualTypeOf<
      NativeSceneReadonly<NodeComponents['variableModeOverrides']>
    >();
  });

  it('keeps the same components required and the same components optional', () => {
    type RequiredKeys<T> = {
      [K in keyof T]-?: undefined extends T[K] ? never : K;
    }[keyof T];

    expectTypeOf<RequiredKeys<NativeSceneNodeComponentsSnapshot>>().toEqualTypeOf<
      RequiredKeys<NodeComponents>
    >();
  });

  it('projects componentSet from its live definition rather than redeclaring it', () => {
    expectTypeOf<
      NonNullable<NativeSceneNodeComponentsSnapshot['componentSet']>
    >().toEqualTypeOf<NativeSceneReadonly<ComponentSetComponent>>();
  });

  it('projects instance from its live definition rather than redeclaring it', () => {
    expectTypeOf<
      NonNullable<NativeSceneNodeComponentsSnapshot['instance']>
    >().toEqualTypeOf<NativeSceneReadonly<InstanceComponent>>();
  });
});

/**
 * The text snapshot is the one deliberately-diverging projection: `doc` is a
 * live `Y.XmlFragment` swapped for its PM-JSON form. Every other field must
 * stay in lockstep with `TextComponent`.
 */
describe('NativeTextComponentSnapshot', () => {
  it('carries exactly the keys of TextComponent', () => {
    expectTypeOf<keyof NativeTextComponentSnapshot>().toEqualTypeOf<
      keyof TextComponent
    >();
  });

  it('matches TextComponent on every field except the swapped doc', () => {
    expectTypeOf<Omit<NativeTextComponentSnapshot, 'doc'>>().toEqualTypeOf<
      NativeSceneReadonly<Omit<TextComponent, 'doc'>>
    >();
  });

  it('does not carry the live Yjs fragment', () => {
    expectTypeOf<
      NativeTextComponentSnapshot['doc']
    >().not.toEqualTypeOf<TextComponent['doc']>();
  });
});
