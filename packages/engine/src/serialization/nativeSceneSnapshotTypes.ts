import type { LayoutChildConfig } from '../layout/types';
import type {
  AppearanceComponent,
  ArrowheadComponent,
  ChildrenComponent,
  ComponentLayerComponent,
  ComponentPropertiesComponent,
  ComponentPropertyDefsComponent,
  ComponentPropertyRefsComponent,
  ComponentSetComponent,
  ComponentVariantComponent,
  ConstraintsComponent,
  CornerRadiusComponent,
  CornerSmoothingComponent,
  EffectsComponent,
  ExportSettingsComponent,
  FillComponent,
  ImageComponent,
  InstanceComponent,
  LayoutGridComponent,
  NodeType,
  PathComponent,
  PointsComponent,
  StrokeComponent,
  TextComponent,
  TransformComponent,
  ValueSourcesComponent,
} from '../nodes/types';
import type { InstanceOverridesComponent } from '../scene/componentIdentity';
import type { RadialShapeComponent } from '../nodes/radialShape';
import type { TextDocJson } from '../nodes/text/textDocFragment';

export const NATIVE_SCENE_SNAPSHOT_LIMITS = Object.freeze({
  maxNodes: 10_000,
  maxRoots: 256,
  maxDepth: 256,
  maxStringLength: 16_384,
  maxCanonicalJsonBytes: 64 * 1024 * 1024,
  maxComponentItems: 2_048,
  maxPathVertices: 100_000,
});

/** Recursive readonly projection used by the public wire DTOs. */
export type NativeSceneReadonly<T> = T extends
  | string
  | number
  | boolean
  | null
  | undefined
  ? T
  : T extends (...args: never[]) => unknown
    ? never
    : T extends readonly (infer Item)[]
      ? readonly NativeSceneReadonly<Item>[]
      : T extends object
        ? { readonly [Key in keyof T]: NativeSceneReadonly<T[Key]> }
        : T;

/**
 * `TextComponent` minus its one non-portable field. `doc` is a live
 * `Y.XmlFragment` that cannot cross a serialization boundary, so it is swapped
 * for the PM-JSON projection — but every OTHER field is DERIVED, so a field
 * added to `TextComponent` lands here automatically instead of drifting.
 */
export type NativeTextComponentSnapshot = NativeSceneReadonly<
  Omit<TextComponent, 'doc'>
> & {
  readonly doc: NativeSceneReadonly<TextDocJson>;
};

/** Canonical persistence name for runtime Token Theme selections on a node subtree. */
export interface NativeTokenThemeOverridesSnapshot {
  readonly overrides: Readonly<Record<string, string>>;
}

/** Closed pure-data counterpart of NodeComponents. No field owns live runtime state. */
export interface NativeSceneNodeComponentsSnapshot {
  readonly transform: NativeSceneReadonly<TransformComponent>;
  readonly appearance: NativeSceneReadonly<AppearanceComponent>;
  readonly fills?: NativeSceneReadonly<FillComponent>;
  readonly strokes?: NativeSceneReadonly<StrokeComponent>;
  readonly effects?: NativeSceneReadonly<EffectsComponent>;
  readonly cornerRadius?: NativeSceneReadonly<CornerRadiusComponent>;
  readonly cornerSmoothing?: NativeSceneReadonly<CornerSmoothingComponent>;
  readonly radialShape?: NativeSceneReadonly<RadialShapeComponent>;
  readonly children?: NativeSceneReadonly<ChildrenComponent>;
  readonly layoutChild?: NativeSceneReadonly<LayoutChildConfig>;
  readonly constraints?: NativeSceneReadonly<ConstraintsComponent>;
  readonly layoutGrids?: NativeSceneReadonly<LayoutGridComponent>;
  readonly text?: NativeTextComponentSnapshot;
  readonly points?: NativeSceneReadonly<PointsComponent>;
  readonly arrowheads?: NativeSceneReadonly<ArrowheadComponent>;
  readonly image?: NativeSceneReadonly<ImageComponent>;
  readonly path?: NativeSceneReadonly<PathComponent>;
  readonly exportSettings?: NativeSceneReadonly<ExportSettingsComponent>;
  readonly componentSet?: NativeSceneReadonly<ComponentSetComponent>;
  readonly componentVariant?: NativeSceneReadonly<ComponentVariantComponent>;
  readonly componentLayer?: NativeSceneReadonly<ComponentLayerComponent>;
  readonly instance?: NativeSceneReadonly<InstanceComponent>;
  readonly instanceOverrides?: NativeSceneReadonly<InstanceOverridesComponent>;
  readonly componentPropertyDefs?: NativeSceneReadonly<ComponentPropertyDefsComponent>;
  readonly componentPropertyRefs?: NativeSceneReadonly<ComponentPropertyRefsComponent>;
  readonly componentProperties?: NativeSceneReadonly<ComponentPropertiesComponent>;
  readonly valueSources?: NativeSceneReadonly<ValueSourcesComponent>;
  readonly themeOverrides?: NativeSceneReadonly<NativeTokenThemeOverridesSnapshot>;
}

export interface NativeSceneNodeSnapshot {
  readonly id: string;
  readonly type: NodeType;
  readonly name: string;
  /**
   * Null for detached roots. A selected component-set variant retains the set
   * parent when that set is included as a dependency, preserving membership.
   */
  readonly parentId: string | null;
  readonly components: NativeSceneNodeComponentsSnapshot;
}

export interface NativeSceneSnapshotV4 {
  readonly schemaVersion: 4;
  readonly nodes: readonly NativeSceneNodeSnapshot[];
  /** The roots to render. Detached dependency roots are intentionally omitted. */
  readonly rootIds: readonly string[];
}

export type NativeSceneSnapshot = NativeSceneSnapshotV4;
